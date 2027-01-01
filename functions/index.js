/**
 * Urban Swing Cloud Functions - Main Entry Point
 *
 * This file orchestrates all Firebase Cloud Functions by importing
 * and re-exporting them from their respective modules.
 *
 * Module Structure:
 * - spotify-auth.js: Spotify token exchange and refresh
 * - email-notifications.js: Automated email sending
 * - user-management.js: User account operations
 * - Stripe payment functions: Student payments and concessions
 */

const admin = require("firebase-admin");
const {setGlobalOptions} = require("firebase-functions/v2");

// Load environment variables
require("dotenv").config();

// Initialize Firebase Admin (only once)
admin.initializeApp();

// Set global options for all v2 functions
setGlobalOptions({
  maxInstances: 10,
  region: "us-central1",
});

// ========================================
// SPOTIFY AUTHENTICATION
// ========================================
const {
  exchangeSpotifyToken,
  refreshSpotifyToken,
} = require("./spotify-auth");

if (process.env.FUNCTIONS_EMULATOR !== "true") {
  exports.exchangeSpotifyToken = exchangeSpotifyToken;
  exports.refreshSpotifyToken = refreshSpotifyToken;
}

// ========================================
// EMAIL NOTIFICATIONS
// ========================================
const {
  sendNewStudentEmail,
  sendAccountSetupEmail,
  sendMerchOrderEmail,
  sendPortalInvitationEmail,
  sendLowBalanceEmail,
  sendExpiryWarningEmails,
  sendImproverPromotionAlert,
  sendMembershipRenewalSuccessEmail,
  sendMembershipRenewalFailureEmail,
  sendMembershipExpiringSoonEmail,
} = require("./email-notifications");

exports.sendNewStudentEmail = sendNewStudentEmail;
exports.sendAccountSetupEmail = sendAccountSetupEmail;
exports.sendMerchOrderEmail = sendMerchOrderEmail;
exports.sendPortalInvitationEmail = sendPortalInvitationEmail;
exports.sendLowBalanceEmail = sendLowBalanceEmail;
exports.sendExpiryWarningEmails = sendExpiryWarningEmails;
exports.sendImproverPromotionAlert = sendImproverPromotionAlert;
exports.sendMembershipRenewalSuccessEmail = sendMembershipRenewalSuccessEmail;
exports.sendMembershipRenewalFailureEmail = sendMembershipRenewalFailureEmail;
exports.sendMembershipExpiringSoonEmail = sendMembershipExpiringSoonEmail;

// ========================================
// USER MANAGEMENT
// ========================================
const {
  disableUserAccount,
  enableUserAccount,
  exportAuthUsers,
} = require("./user-management");

exports.disableUserAccount = disableUserAccount;
exports.enableUserAccount = enableUserAccount;
exports.exportAuthUsers = exportAuthUsers;
exports.reconcileStudentEmail = require("./student-email").reconcileStudentEmail;

// ========================================
// STRIPE PAYMENT FUNCTIONS
// ========================================
const {createStudentWithPayment} = require("./create-student-payment");
const {getAvailablePackages} = require("./get-available-packages");
const {checkRegistrationStatus} = require("./check-registration-status");
const {processCasualPayment} = require("./process-casual-payment");
const {processConcessionPurchase} = require("./process-concession-purchase");
const {processWorkshopPayment} = require("./process-workshop-payment");
const {deregisterWorkshop} = require("./deregister-workshop");

exports.createStudentWithPayment = createStudentWithPayment;
exports.getAvailablePackages = getAvailablePackages;
exports.checkRegistrationStatus = checkRegistrationStatus;
exports.processCasualPayment = processCasualPayment;
exports.processConcessionPurchase = processConcessionPurchase;
exports.processWorkshopPayment = processWorkshopPayment;
exports.deregisterWorkshop = deregisterWorkshop;

// ========================================
// MEMBERSHIP FUNCTIONS
// ========================================
const {
  processOneTimeMembershipPurchase,
  processRecurringMembershipPurchase,
} = require("./process-membership-purchase");

const {
  toggleMembershipAutoRenew,
  cancelMembership,
  updateMembershipPaymentMethod,
} = require("./membership-management");

const {stripeWebhookMemberships} = require("./stripe-webhook-memberships");

const {adminAssignMembership} = require("./admin-assign-membership");

const {checkExpiredMemberships} = require("./scheduled-membership-expiry");

const {updateMembershipExpiry} = require("./update-membership-expiry");

exports.processOneTimeMembershipPurchase = processOneTimeMembershipPurchase;
exports.processRecurringMembershipPurchase = processRecurringMembershipPurchase;
exports.toggleMembershipAutoRenew = toggleMembershipAutoRenew;
exports.cancelMembership = cancelMembership;
exports.updateMembershipPaymentMethod = updateMembershipPaymentMethod;
exports.stripeWebhookMemberships = stripeWebhookMemberships;
exports.adminAssignMembership = adminAssignMembership;
exports.checkExpiredMemberships = checkExpiredMemberships;
exports.updateMembershipExpiry = updateMembershipExpiry;

// ========================================
// TRANSACTION MANAGEMENT
// ========================================
const {updateClassDate} = require("./update-class-date");
const {processRefund} = require("./process-refund");

exports.updateClassDate = updateClassDate;
exports.processRefund = processRefund;

// ========================================
// DATABASE MANAGEMENT
// ========================================
const {listCollections} = require("./list-collections");
const {manageAuthUsers} = require("./manage-auth-users");

exports.listCollections = listCollections;
exports.manageAuthUsers = manageAuthUsers;
