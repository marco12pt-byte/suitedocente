// =====================================================================
// SuiteDocente · Módulo compartido de Firebase Auth (Google) + Firestore
// Parametrizado por slug: cada app usa la colección `${slug}_app/{userId}`
// Los módulos de Firebase se cargan dinámicamente desde gstatic.com para
// que el modo local funcione sin errores aunque no haya conexión.
// =====================================================================

export const EMBEDDED_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCZ-VY_swTKeEOB0F4IicFEvLsQfP8-Itc',
  authDomain: 'cuadernos-4177e.firebaseapp.com',
  projectId: 'cuadernos-4177e',
  storageBucket: 'cuadernos-4177e.firebasestorage.app',
  messagingSenderId: '360789740746',
  appId: '1:360789740746:web:ca4687a751783a48abf833'
};

const FIREBASE_SDK_VERSION = '10.12.5';

export function createFirebaseSync(options = {}) {
  const {
    slug,
    embeddedConfig = EMBEDDED_FIREBASE_CONFIG,
    getCustomConfig = () => null,
    getState = () => ({}),
    onRemoteState = () => {},
    onRemotePrivateAi = () => {},
    getPrivateAiPayload = () => null,
    onSynced = () => {},
    onStatusChange = () => {},
    onAuthChange = () => {},
    onPermissionDenied = () => {}
  } = options;

  if (!slug || typeof slug !== 'string') {
    throw new Error('createFirebaseSync requiere un "slug" de aplicación válido.');
  }

  const collectionName = `${slug}_app`;

  const state = {
    sdk: null,
    app: null,
    auth: null,
    db: null,
    user: null,
    unsubscribeDoc: null,
    applyingRemote: false,
    saveTimer: null
  };

  function getEffectiveConfig() {
    const custom = getCustomConfig();
    const candidate = custom && custom.apiKey ? custom : embeddedConfig;
    if (candidate && candidate.apiKey && candidate.projectId && candidate.authDomain) {
      return candidate;
    }
    return null;
  }

  function hasApp() {
    return Boolean(state.app);
  }

  function isConnected() {
    return Boolean(state.user && state.db);
  }

  function isApplyingRemote() {
    return Boolean(state.applyingRemote);
  }

  function getUser() {
    return state.user;
  }

  function stopRealtimeSync() {
    if (state.unsubscribeDoc) {
      state.unsubscribeDoc();
      state.unsubscribeDoc = null;
    }
  }

  async function ensureInitialized() {
    const cfg = getEffectiveConfig();
    if (!cfg) return false;
    if (state.app && state.auth && state.db) return true;

    const [appMod, authMod, fsMod] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
    ]);
    state.sdk = { ...appMod, ...authMod, ...fsMod };
    state.app = appMod.getApps().length ? appMod.getApps()[0] : appMod.initializeApp(cfg);
    state.auth = authMod.getAuth(state.app);
    state.db = fsMod.getFirestore(state.app);

    authMod.onAuthStateChanged(state.auth, user => {
      if (user) {
        state.user = user;
        startRealtimeSync(user);
      } else {
        stopRealtimeSync();
        state.user = null;
        onStatusChange('local', 'Modo local aislado');
        onAuthChange(null);
      }
    });
    return true;
  }

  function startRealtimeSync(user) {
    stopRealtimeSync();
    if (!state.db || !state.sdk) return;
    onStatusChange('syncing', 'Sincronizando nube...');
    const docRef = state.sdk.doc(state.db, collectionName, user.uid);

    state.unsubscribeDoc = state.sdk.onSnapshot(
      docRef,
      snap => {
        if (snap.exists()) {
          const remoteData = snap.data();

          if (remoteData && remoteData._privateAi) {
            onRemotePrivateAi(remoteData._privateAi);
          }

          const localState = getState();
          const remoteUpdated = remoteData && remoteData.updatedAt ? Date.parse(remoteData.updatedAt) : 0;
          const localUpdated = localState && localState.updatedAt ? Date.parse(localState.updatedAt) : 0;
          if (remoteUpdated > localUpdated) {
            state.applyingRemote = true;
            try {
              onRemoteState(remoteData);
            } finally {
              state.applyingRemote = false;
            }
          } else if (localUpdated > remoteUpdated) {
            pushNow();
          }
        } else {
          pushNow();
        }
        onStatusChange('cloud', `Nube · ${user.email ? user.email.split('@')[0] : 'Conectado'}`);
        onAuthChange(user);
      },
      err => {
        stopRealtimeSync();
        if (err && (err.code === 'permission-denied' || String(err.message).includes('permission'))) {
          state.sdk.signOut(state.auth).catch(() => {});
          state.user = null;
          onStatusChange('local', 'Modo local aislado');
          onPermissionDenied(err);
        } else {
          onStatusChange('local', 'Modo local (sin conexión)');
        }
        onAuthChange(state.user);
      }
    );
  }

  function schedulePush() {
    if (!state.user || !state.db) return;
    clearTimeout(state.saveTimer);
    onStatusChange('syncing', 'Guardando en nube...');
    state.saveTimer = setTimeout(pushNow, 500);
  }

  async function pushNow() {
    if (!state.user || !state.db || !state.sdk) return;
    try {
      const docRef = state.sdk.doc(state.db, collectionName, state.user.uid);
      const payload = { ...getState() };
      payload._privateAi = getPrivateAiPayload();
      await state.sdk.setDoc(docRef, payload, { merge: false });
      onSynced();
      onStatusChange('cloud', `Nube · ${state.user.email ? state.user.email.split('@')[0] : 'Conectado'}`);
    } catch (err) {
      if (err && err.code === 'permission-denied') {
        stopRealtimeSync();
        state.sdk.signOut(state.auth).catch(() => {});
        state.user = null;
        onStatusChange('local', 'Modo local aislado');
      } else {
        onStatusChange('local', 'Guardado local (pendiente nube)');
      }
    }
  }

  async function signInWithGoogle() {
    const ok = await ensureInitialized();
    if (!ok) {
      return { ok: false, reason: 'no-config' };
    }
    const provider = new state.sdk.GoogleAuthProvider();
    await state.sdk.signInWithPopup(state.auth, provider);
    return { ok: true };
  }

  async function signOut() {
    stopRealtimeSync();
    if (state.auth && state.sdk) {
      await state.sdk.signOut(state.auth).catch(() => {});
    }
    state.user = null;
    onStatusChange('local', 'Modo local aislado');
    onAuthChange(null);
  }

  return {
    getEffectiveConfig,
    hasApp,
    isConnected,
    isApplyingRemote,
    getUser,
    ensureInitialized,
    stopRealtimeSync,
    schedulePush,
    pushNow,
    signInWithGoogle,
    signOut
  };
}
