// Stripe Configuration
// Get your publishable key from: https://dashboard.stripe.com/test/apikeys
// IMPORTANT: Use TEST key (pk_test_...) until ready for production

const stripeConfig = {
  // Publishable key - safe to expose in frontend code
  
  // The local emulator uses the test key; deployed sites and port 5500 use the live key.
  publishableKey: window.LOCAL_TESTING
    ? 'pk_test_51SPfib2MQLVEscGZezLfQYssQwPb8Byqhvz3nf5LzRkfXl5i21d3TOrhLpIUZjG3C8ssPL9rCteVD1dfnKKvwE9U00TbtXaQHn'
    : 'pk_live_51SPfib2MQLVEscGZySZULigFX7ivWq7XyjKjZRtecr3z0ROjbTUEODddTb31g03RFbVAJXAmUZhuG24awLvFOvHz00fyeKyjYi'

};

// Note: The secret key (sk_test_...) should NEVER be in frontend code
// Production secrets belong in Secret Manager; emulator secrets use functions/.secret.local.
