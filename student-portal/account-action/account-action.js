import { validatePasswordStrength, validatePasswordMatch } from '/js/utils/form-validation-helpers.js';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');
const actionCode = params.get('oobCode');
const title = document.getElementById('action-title');
const description = document.getElementById('action-description');
const accountEmail = document.getElementById('account-email');
const message = document.getElementById('action-message');
const confirmButton = document.getElementById('confirm-button');
const resetForm = document.getElementById('reset-form');
const resetButton = document.getElementById('reset-button');
const recoveryResetButton = document.getElementById('recovery-reset-button');
const portalLink = document.getElementById('portal-link');
let recoveredEmail = null;

function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle('is-error', isError);
}

function actionError(error) {
    console.error('Account action failed:', error.code || 'unknown');
    switch (error.code) {
        case 'auth/expired-action-code':
        case 'auth/invalid-action-code':
        case 'auth/user-not-found':
        case 'auth/user-disabled':
            return 'This link is invalid, expired or has already been used. Please request a new link or contact Urban Swing.';
        case 'auth/network-request-failed':
            return 'Could not connect. Please check your connection and try again.';
        case 'auth/too-many-requests':
            return 'Too many attempts. Please wait and try again.';
        case 'auth/weak-password':
            return 'That password does not meet the account security requirements. Please choose another.';
        default:
            return 'Something went wrong. Please try again or contact Urban Swing.';
    }
}

async function initializeAccountAction() {
    try {
        if (!window.auth) {
            throw new Error('Firebase Auth is unavailable');
        }
        if (!actionCode || !['verifyEmail', 'verifyAndChangeEmail', 'resetPassword', 'recoverEmail'].includes(mode)) {
            title.textContent = 'Unable to open this link';
            description.textContent = 'This account action is missing or not supported. Please contact Urban Swing.';
            portalLink.hidden = false;
            return;
        }

        if (mode === 'resetPassword') {
            const email = await window.auth.verifyPasswordResetCode(actionCode);
            title.textContent = 'Reset your password';
            description.textContent = 'Choose a new password for your Urban Swing account.';
            accountEmail.textContent = email;
            accountEmail.hidden = false;
            resetForm.hidden = false;
            return;
        }

        const info = await window.auth.checkActionCode(actionCode);
        const expectedOperation = {
            verifyEmail: 'VERIFY_EMAIL',
            verifyAndChangeEmail: 'VERIFY_AND_CHANGE_EMAIL',
            recoverEmail: 'RECOVER_EMAIL'
        }[mode];
        if (info.operation !== expectedOperation || !info.data?.email) {
            throw new Error('Unexpected account action');
        }

        accountEmail.textContent = info.data.email;
        accountEmail.hidden = false;
        if (mode === 'verifyEmail') {
            title.textContent = 'Verify your email';
            description.textContent = 'Confirm that this email address belongs to you.';
            confirmButton.textContent = 'Verify email';
        } else if (mode === 'verifyAndChangeEmail') {
            title.textContent = 'Confirm your new email';
            description.textContent = 'Confirm that this is your new email address.';
            confirmButton.textContent = 'Confirm email change';
        } else {
            recoveredEmail = info.data.email;
            title.textContent = 'Recover your email address';
            description.textContent = 'Confirm to restore this email address to your account.';
            confirmButton.textContent = 'Restore email address';
        }
        confirmButton.hidden = false;
    } catch (error) {
        title.textContent = 'Unable to open this link';
        description.textContent = '';
        showMessage(actionError(error), true);
        portalLink.hidden = false;
    }
}

async function confirmAccountAction() {
    confirmButton.disabled = true;
    showMessage('');
    try {
        await window.auth.applyActionCode(actionCode);
        confirmButton.hidden = true;
        portalLink.hidden = false;
        if (mode === 'verifyEmail') {
            title.textContent = 'Email verified';
            description.textContent = 'Your email is verified. Sign in to finish setting up your account.';
        } else if (mode === 'verifyAndChangeEmail') {
            title.textContent = 'Email address changed';
            description.textContent = 'Your login email has changed. Sign in with your new email to update your student profile.';
        } else {
            title.textContent = 'Email address restored';
            description.textContent = 'Your login email has been restored. Sign in with this email to update your student profile. If you did not request the change, reset your password.';
            recoveryResetButton.hidden = false;
        }
    } catch (error) {
        showMessage(actionError(error), true);
        portalLink.hidden = false;
    } finally {
        confirmButton.disabled = false;
    }
}

async function resetPassword(event) {
    event.preventDefault();
    const password = document.getElementById('new-password').value;
    const confirmation = document.getElementById('confirm-password').value;
    const strength = validatePasswordStrength(password);
    const match = validatePasswordMatch(password, confirmation);
    if (!strength.isValid || !match.isValid) {
        showMessage(!strength.isValid ? strength.message : match.message, true);
        return;
    }

    resetButton.disabled = true;
    showMessage('');
    try {
        await window.auth.confirmPasswordReset(actionCode, password);
        resetForm.reset();
        resetForm.hidden = true;
        title.textContent = 'Password reset';
        description.textContent = 'Your password has been updated. You can now sign in.';
        portalLink.hidden = false;
    } catch (error) {
        showMessage(actionError(error), true);
        portalLink.hidden = false;
    } finally {
        resetButton.disabled = false;
    }
}

async function sendRecoveryReset() {
    recoveryResetButton.disabled = true;
    showMessage('');
    try {
        await window.auth.sendPasswordResetEmail(recoveredEmail);
        recoveryResetButton.hidden = true;
        showMessage('Password reset email sent. Please check your inbox.');
    } catch (error) {
        showMessage(actionError(error), true);
    } finally {
        recoveryResetButton.disabled = false;
    }
}

confirmButton.addEventListener('click', confirmAccountAction);
resetForm.addEventListener('submit', resetPassword);
recoveryResetButton.addEventListener('click', sendRecoveryReset);
initializeAccountAction();
