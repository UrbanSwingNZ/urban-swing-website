/**
 * API Configuration
 * Defines API endpoints for Firebase Cloud Functions
 */

// Firebase Functions region and project ID
const FUNCTIONS_REGION = 'us-central1';
const PROJECT_ID = window.LOCAL_TESTING ? window.LOCAL_TEST_PROJECT : 'directed-curve-447204-j4';
const FUNCTIONS_BASE_URL = window.LOCAL_TESTING
    ? `http://127.0.0.1:5001/${PROJECT_ID}/${FUNCTIONS_REGION}`
    : `https://${FUNCTIONS_REGION}-${PROJECT_ID}.cloudfunctions.net`;

/**
 * API Configuration Object
 * Contains all API endpoints for the application
 */
const API_CONFIG = {
    /**
     * Process casual entry payment
     * POST endpoint for processing casual class payments
     */
    CASUAL_PAYMENT: `${FUNCTIONS_BASE_URL}/processCasualPayment`,
    
    /**
     * Process concession package purchase
     * POST endpoint for processing concession purchases
     */
    CONCESSION_PURCHASE: `${FUNCTIONS_BASE_URL}/processConcessionPurchase`,

    /**
     * Process workshop registration payment
     * POST endpoint for processing workshop registration payments
     */
    WORKSHOP_PAYMENT: `${FUNCTIONS_BASE_URL}/processWorkshopPayment`,

    /**
     * Cancel a student's workshop registration
     * POST endpoint: { studentId, workshopId }
     */
    WORKSHOP_DEREGISTER: `${FUNCTIONS_BASE_URL}/deregisterWorkshop`,

    /**
     * Process one-time membership purchase
     * POST endpoint for non-recurring membership payments
     */
    MEMBERSHIP_PURCHASE_ONETIME: `${FUNCTIONS_BASE_URL}/processOneTimeMembershipPurchase`,

    /**
     * Process recurring membership purchase
     * POST endpoint for auto-renewing membership subscriptions
     */
    MEMBERSHIP_PURCHASE_RECURRING: `${FUNCTIONS_BASE_URL}/processRecurringMembershipPurchase`,

    /**
     * Toggle membership auto-renew
     * POST endpoint: { membershipId, enabled }
     */
    MEMBERSHIP_TOGGLE_AUTORENEW: `${FUNCTIONS_BASE_URL}/toggleMembershipAutoRenew`,

    /**
     * Cancel membership
     * POST endpoint: { membershipId, cancelledBy }
     */
    MEMBERSHIP_CANCEL: `${FUNCTIONS_BASE_URL}/cancelMembership`,

    /**
     * Update membership payment method
     * POST endpoint: { membershipId, paymentMethodId }
     */
    MEMBERSHIP_UPDATE_PAYMENT: `${FUNCTIONS_BASE_URL}/updateMembershipPaymentMethod`,

    STUDENT_REGISTRATION_PAYMENT: `${FUNCTIONS_BASE_URL}/createStudentWithPayment`
};

// Make API_CONFIG available globally for non-module scripts
window.API_CONFIG = API_CONFIG;

console.log('API Config initialized:', API_CONFIG);
