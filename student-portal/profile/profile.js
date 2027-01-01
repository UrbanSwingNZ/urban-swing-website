/**
 * Profile & Settings Page (Refactored)
 * Handles loading and updating student profile information
 */

import { ConfirmationModal } from '/components/modals/confirmation-modal.js';

// Current state
let currentStudent = null;
let currentStudentId = null;
let isViewingAsAdmin = false;
let originalData = {};

// Cancel modal instance
let cancelModal = null;

/**
 * Initialize profile page
 */
async function initializeProfile() {
    // Initialize cancel confirmation modal
    cancelModal = new ConfirmationModal({
        title: 'Unsaved Changes',
        message: `
            <p>You have unsaved changes. Are you sure you want to cancel?</p>
            <p class="text-muted">Your changes will be lost if you leave this page.</p>
        `,
        icon: 'fas fa-exclamation-triangle',
        confirmText: 'Leave Page',
        confirmClass: 'btn-delete',
        cancelText: 'Stay on Page',
        cancelClass: 'btn-cancel',
        onConfirm: () => {
            navigateTo('../dashboard/index.html');
        }
    });
    
    // Check if there's a selected student ID in sessionStorage
    // If yes, we're in admin mode viewing a specific student
    currentStudentId = sessionStorage.getItem('currentStudentId');
    
    if (currentStudentId) {
        // Admin view with selected student - load that student's profile
        console.log('Loading student from session:', currentStudentId);
        isViewingAsAdmin = true;
        window.isViewingAsAdmin = true;
        await loadStudentById(currentStudentId);
    } else {
        // Check if we're an admin without a student selected, or a regular student
        isViewingAsAdmin = isAdminView();
        window.isViewingAsAdmin = isViewingAsAdmin;
        
        if (isViewingAsAdmin) {
            // Admin view - no student selected, show empty state
            console.log('Admin view - waiting for student selection');
        } else {
            // Student view - load current user's profile
            await loadCurrentStudentProfile();
        }
    }
    
    // Setup form handlers
    setupFormHandlers();
}

/**
 * Load current logged-in student's profile
 */
async function loadCurrentStudentProfile() {
    try {
        const student = await getCurrentStudent();
        
        if (!student) {
            console.error('Student not found');
            showSnackbar('Error: Your student record could not be found.', 'error');
            setTimeout(() => {
                navigateTo('../index.html');
            }, 2000);
            return;
        }
        
        currentStudentId = student.id;
        currentStudent = student;
        window.currentStudent = student; // Expose for header UI
        
        loadProfileData(currentStudent, currentStudentId);
        
    } catch (error) {
        console.error('Error loading student profile:', error);
        showSnackbar('Error loading your profile. Please try again.', 'error');
    }
}

/**
 * Load student by ID (used when navigating from another page)
 */
async function loadStudentById(studentId) {
    try {
        const student = await getStudentById(studentId);
        
        if (!student) {
            showSnackbar('Error: Student not found.', 'error');
            return;
        }
        
        loadStudentProfile(student);
        
    } catch (error) {
        console.error('Error loading student profile:', error);
        showSnackbar('Error loading student profile. Please try again.', 'error');
    }
}

/**
 * Load profile when student is selected (admin view)
 * This is called from student-loader.js
 */
async function loadStudentProfile(student) {
    currentStudent = student;
    currentStudentId = student.id;
    window.currentStudent = student; // Expose for header UI
    
    // Ensure we're tracking admin status correctly
    isViewingAsAdmin = isAdminView();
    window.isViewingAsAdmin = isViewingAsAdmin; // Expose for other modules
    
    loadProfileData(student, student.id);
    
    // Dispatch event for other modules to respond to student load
    window.dispatchEvent(new CustomEvent('studentLoaded', { 
        detail: { student, isAdminView: isViewingAsAdmin } 
    }));
}

/**
 * Load profile data into form
 */
function loadProfileData(student, studentId) {
    // Show profile content
    document.getElementById('empty-state').style.display = 'none';
    document.getElementById('profile-content').style.display = 'block';
    
    // Update header
    document.getElementById('profile-name').textContent = `${student.firstName} ${student.lastName}`;
    
    // Show student ID only for admin users
    const profileIdElement = document.getElementById('profile-id');
    if (isViewingAsAdmin) {
        profileIdElement.textContent = `Student ID: ${studentId}`;
        profileIdElement.style.display = 'block';
    } else {
        profileIdElement.style.display = 'none';
    }
    
    // Load form fields
    document.getElementById('firstName').value = student.firstName || '';
    document.getElementById('lastName').value = student.lastName || '';
    document.getElementById('email').value = student.email || '';
    document.getElementById('phoneNumber').value = student.phoneNumber || '';
    document.getElementById('pronouns').value = student.pronouns || '';
    document.getElementById('emailConsent').checked = student.emailConsent || false;
    document.getElementById('email-password-group').hidden = true;
    document.getElementById('email-current-password').value = '';
    document.getElementById('email-current-password').required = false;
    
    // Show/hide admin notes based on authorization
    const adminNotesSection = document.getElementById('admin-notes-section');
    if (isViewingAsAdmin) {
        adminNotesSection.style.display = 'block';
        document.getElementById('adminNotes').value = student.adminNotes || '';
    } else {
        adminNotesSection.style.display = 'none';
    }
    
    // Store original data for comparison
    originalData = { ...student };
    
    // Disable buttons initially (no changes yet)
    updateButtonStates(false);
}

/**
 * Setup form event handlers
 */
function setupFormHandlers() {
    // Form submit
    document.getElementById('profile-form').addEventListener('submit', handleFormSubmit);
    
    // Cancel button
    document.getElementById('cancel-btn').addEventListener('click', handleCancel);
    
    // Add change listeners to all form fields
    const formFields = [
        'firstName', 'lastName', 'email', 'phoneNumber', 
        'pronouns', 'emailConsent'
    ];
    
    formFields.forEach(fieldId => {
        const field = document.getElementById(fieldId);
        if (field) {
            field.addEventListener('input', handleFormChange);
            field.addEventListener('change', handleFormChange);
        }
    });
    
    // Add listener for admin notes if visible
    const adminNotesField = document.getElementById('adminNotes');
    if (adminNotesField) {
        adminNotesField.addEventListener('input', handleFormChange);
    }
}

/**
 * Handle form field changes
 */
function handleFormChange() {
    const emailChanged = document.getElementById('email').value.trim().toLowerCase() !==
        String(originalData.email || '').trim().toLowerCase();
    const needsPassword = !isViewingAsAdmin && emailChanged;
    document.getElementById('email-password-group').hidden = !needsPassword;
    document.getElementById('email-current-password').required = needsPassword;
    const hasChanges = checkForChanges();
    updateButtonStates(hasChanges);
}

/**
 * Update button states based on whether there are changes
 */
function updateButtonStates(hasChanges) {
    const saveButton = document.getElementById('save-btn');
    const cancelButton = document.getElementById('cancel-btn');
    
    if (saveButton) {
        saveButton.disabled = !hasChanges;
    }
    
    // Cancel button should always be enabled
    if (cancelButton) {
        cancelButton.disabled = false;
    }
}

/**
 * Handle form submission
 */
async function handleFormSubmit(event) {
    event.preventDefault();
    
    if (!currentStudent) {
        showSnackbar('No student selected', 'error');
        return;
    }
    
    let profileSaved = false;
    let emailChangeRequested = false;
    try {
        // Show loading spinner
        showLoading(true);
        
        // Collect form data
        const updatedData = {
            firstName: document.getElementById('firstName').value.trim(),
            lastName: document.getElementById('lastName').value.trim(),
            email: document.getElementById('email').value.trim().toLowerCase(),
            phoneNumber: document.getElementById('phoneNumber').value.trim(),
            pronouns: document.getElementById('pronouns').value.trim(),
            emailConsent: document.getElementById('emailConsent').checked
        };
        
        // Validate required fields
        if (!updatedData.firstName || !updatedData.lastName || !updatedData.email || !updatedData.phoneNumber) {
            showSnackbar('Please fill in all required fields (First Name, Last Name, Email, Phone Number)', 'warning');
            showLoading(false);
            return;
        }
        
        // Validate email format
        if (!isValidEmail(updatedData.email)) {
            showSnackbar('Please enter a valid email address', 'warning');
            showLoading(false);
            return;
        }

        const newEmail = updatedData.email;
        const emailChanged = newEmail !== String(originalData.email || '').trim().toLowerCase();
        let authUser = null;
        if (emailChanged && isViewingAsAdmin) {
            const linkedUsers = await window.db.collection('users')
                .where('studentId', '==', currentStudentId).limit(1).get();
            if (!linkedUsers.empty) {
                throw new Error('Students with portal accounts must change their own email in their profile.');
            }
        } else if (emailChanged) {
            authUser = firebase.auth().currentUser;
            if (!authUser || !authUser.email) {
                throw new Error('Please sign in again before changing your email.');
            }
            const credential = firebase.auth.EmailAuthProvider.credential(
                authUser.email, document.getElementById('email-current-password').value
            );
            await authUser.reauthenticateWithCredential(credential);
            await authUser.getIdToken(true);
            await window.functions.httpsCallable('reconcileStudentEmail')({proposedEmail: newEmail});
            updatedData.email = originalData.email;
        } else if (!isViewingAsAdmin) {
            updatedData.email = originalData.email;
        }
        
        // Generate audit log for changes (excluding admin notes)
        const auditEntries = generateAuditLog(originalData, updatedData, isViewingAsAdmin);
        
        // Get existing admin notes
        let adminNotes = originalData.adminNotes || '';
        
        // If admin is editing, use the admin notes field value
        if (isViewingAsAdmin) {
            adminNotes = document.getElementById('adminNotes').value.trim();
        }
        
        // Append audit entries to admin notes
        adminNotes = appendAuditLog(adminNotes, auditEntries);
        
        // Include admin notes in update
        updatedData.adminNotes = adminNotes;
        
        // Update Firestore
        await window.db.collection('students').doc(currentStudentId).update(updatedData);
        profileSaved = true;
        
        console.log('Profile updated successfully.');
        
        // Update current student object
        currentStudent = { ...currentStudent, ...updatedData };
        originalData = { ...currentStudent };
        
        // Reload the form with updated data (including audit log in admin notes)
        loadProfileData(currentStudent, currentStudentId);
        
        if (authUser) {
            await authUser.verifyBeforeUpdateEmail(newEmail);
            emailChangeRequested = true;
        }
        
        // Hide loading spinner
        showLoading(false);
        
        // Update original data and disable buttons
        originalData = { ...updatedData };
        updateButtonStates(false);
        
        // Show success message
        showSnackbar(emailChangeRequested ?
            'Profile saved. If the address can be used, a confirmation link will be sent to it. Your current email stays unchanged until you confirm.' :
            'Profile updated successfully!', 'success', emailChangeRequested ? 10000 : undefined);
        
    } catch (error) {
        console.error('Error updating profile:', error);
        showLoading(false);
        let message = 'Error updating profile. Please try again.';
        if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
            message = 'Your current password is incorrect.';
        } else if (error.code === 'auth/email-already-in-use' || error.code === 'functions/already-exists') {
            message = 'This email address is already in use.';
        } else if (!error.code || error.code === 'functions/failed-precondition') {
            message = error.message || message;
        }
        if (profileSaved) {
            message = 'Your other profile changes were saved, but we could not confirm whether the email was sent. Check your new inbox or try again. ' + message;
        }
        showSnackbar(message, 'error', 10000);
    }
}

/**
 * Handle cancel button
 */
function handleCancel() {
    // Check if there are unsaved changes
    const hasChanges = checkForChanges();
    
    if (hasChanges) {
        // Show confirmation modal
        cancelModal.show();
    } else {
        // Navigate back to dashboard
        navigateTo('../dashboard/index.html');
    }
}

/**
 * Check if form has unsaved changes
 */
function checkForChanges() {
    if (!currentStudent) return false;
    
    const currentFormData = {
        firstName: document.getElementById('firstName').value.trim(),
        lastName: document.getElementById('lastName').value.trim(),
        email: document.getElementById('email').value.trim().toLowerCase(),
        phoneNumber: document.getElementById('phoneNumber').value.trim(),
        pronouns: document.getElementById('pronouns').value.trim(),
        emailConsent: document.getElementById('emailConsent').checked
    };
    
    if (isViewingAsAdmin) {
        currentFormData.adminNotes = document.getElementById('adminNotes').value.trim();
    }
    
    // Compare with original data
    for (const key in currentFormData) {
        if (!hasFieldChanged(currentFormData[key], originalData[key])) {
            continue;
        }
        return true;
    }
    
    return false;
}

/**
 * Load student dashboard - legacy function for student-loader.js
 */
function loadStudentDashboard(student) {
    loadStudentProfile(student);
}

/**
 * Listen for student selection changes (from admin dropdown)
 */
window.addEventListener('studentSelected', async (event) => {
    const student = event.detail.student;
    
    if (student) {
        loadStudentProfile(student);
    }
});

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    // Wait a bit for auth check to complete
    setTimeout(() => {
        initializeProfile();
    }, 1000);
});
