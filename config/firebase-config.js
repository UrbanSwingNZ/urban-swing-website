// Firebase Configuration
// TODO: Replace these values with your actual Firebase project credentials
// Get these from: Firebase Console > Project Settings > General > Your apps > Web app

window.LOCAL_PRODUCTION_TESTING = ['localhost', '127.0.0.1'].includes(window.location.hostname) &&
  window.location.port === '5500';
window.LOCAL_TESTING = ['localhost', '127.0.0.1'].includes(window.location.hostname) &&
  !window.LOCAL_PRODUCTION_TESTING;
window.LOCAL_TEST_PROJECT = 'demo-urban-swing-test';

if (window.LOCAL_TESTING) {
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:* https://*.stripe.com https://*.stripe.network";
  document.head.appendChild(policy);
}

const firebaseConfig = window.LOCAL_TESTING ? {
  apiKey: 'demo-local-test-key',
  authDomain: 'localhost',
  projectId: window.LOCAL_TEST_PROJECT,
  appId: 'demo-local-test-app'
} : {
  apiKey: "AIzaSyBxcbYQWNbrEqCYY_g8GMxwoZ7prSh7B0Y",
  authDomain: "directed-curve-447204-j4.firebaseapp.com",
  projectId: "directed-curve-447204-j4",
  storageBucket: "directed-curve-447204-j4.firebasestorage.app",
  messagingSenderId: "575294080266",
  appId: "1:575294080266:web:51b1fe5c94ea9dfbe666f3"
};

// Initialize Firebase (this will be used by admin.js)
// Don't modify below unless you know what you're doing
let app, auth, db, functions;

try {
  app = firebase.initializeApp(firebaseConfig);
  auth = firebase.auth();
  if (window.LOCAL_TESTING) {
    auth.useEmulator('http://127.0.0.1:9099');
  }
  
  // Set persistence to LOCAL (persists even when browser is closed) - MUST complete before any auth operations
  auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL)
    .catch((error) => {
      console.error('Error setting auth persistence:', error);
    });
  
  db = firebase.firestore();
  if (window.LOCAL_TESTING) {
    db.useEmulator('127.0.0.1', 8080);
  }
  
  // Initialize Cloud Functions (only if SDK is loaded)
  if (firebase.functions) {
    functions = firebase.app().functions('us-central1');
    if (window.LOCAL_TESTING) {
      functions.useEmulator('127.0.0.1', 5001);
    }
    window.functions = functions;
  }
  
  // Expose to window for global access
  window.db = db;
  window.auth = auth;

  if (window.LOCAL_TESTING) {
    window.addEventListener('DOMContentLoaded', () => {
      const notice = document.createElement('div');
      notice.textContent = 'LOCAL TEST MODE — test data only; emails are not sent';
      notice.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:2147483647;background:#f8d747;color:#111;text-align:center;padding:5px;font-weight:bold';
      document.body.appendChild(notice);
    });
  } else if (window.LOCAL_PRODUCTION_TESTING) {
    window.addEventListener('DOMContentLoaded', () => {
      const notice = document.createElement('div');
      notice.textContent = 'LIVE DATA AND PAYMENTS — changes and emails are real';
      notice.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:2147483647;background:#a00000;color:#fff;text-align:center;padding:5px;font-weight:bold';
      document.body.appendChild(notice);
    });
  }
  
  console.log('Firebase initialized successfully');
} catch (error) {
  console.error('Firebase initialization error:', error);
}
