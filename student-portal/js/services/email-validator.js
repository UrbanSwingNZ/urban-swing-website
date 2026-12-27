/**
 * email-validator.js - Email Validation Service
 * Handles checking if email addresses exist in the database
 */

/**
 * Check if an email address exists in students and/or users collections
 * @param {string} email - The email address to check
 * @returns {Promise<Object>} Object with status and student data if applicable
 * 
 * Return object structure:
 * {
 *   status: 'new' | 'existing-complete' | 'existing-incomplete',
 *   hasStudent: boolean,
 *   hasUser: boolean,
 *   studentData: Object | null - Full student data if exists
 * }
 */
async function checkEmailExists(email) {
    try {
        const normalizedEmail = email.toLowerCase().trim();
        const checkRegistrationStatus = firebase.app()
            .functions('us-central1')
            .httpsCallable('checkRegistrationStatus');
        const response = await checkRegistrationStatus({email: normalizedEmail});
        return response.data;
        
    } catch (error) {
        console.error('Error checking email:', error);
        throw new Error('Failed to check email address');
    }
}

/**
 * Check if a student with the same first and last name exists
 * @param {string} firstName - The first name to check
 * @param {string} lastName - The last name to check
 * @returns {Promise<Object>} Object with hasDuplicate and studentData
 * 
 * Return object structure:
 * {
 *   hasDuplicate: boolean,
 *   studentData: Object | null - Student data if duplicate exists
 * }
 */
async function checkDuplicateName(firstName, lastName) {
    try {
        const normalizedFirst = firstName.trim();
        const normalizedLast = lastName.trim();
        const checkRegistrationStatus = firebase.app()
            .functions('us-central1')
            .httpsCallable('checkRegistrationStatus');
        const response = await checkRegistrationStatus({
            email: 'duplicate-check@urbanswing.local',
            firstName: normalizedFirst,
            lastName: normalizedLast
        });
        return {
            hasDuplicate: response.data.hasDuplicate,
            studentData: null
        };
        
    } catch (error) {
        console.error('Error checking duplicate name:', error);
        // Don't throw - just log and return false to allow registration to continue
        return {
            hasDuplicate: false,
            studentData: null
        };
    }
}
