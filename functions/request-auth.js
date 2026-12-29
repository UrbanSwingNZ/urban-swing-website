const admin = require("firebase-admin");

/**
 * Verify that a caller owns the target student or is authorized staff.
 * @param {object} request Express-style HTTP request.
 * @param {string} studentId Target student document ID.
 * @return {Promise<object>} Authorization result.
 */
async function verifyStudentRequest(request, studentId) {
  const authHeader = request.headers && request.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {status: 401, error: "Unauthorised"};
  }

  let decodedToken;
  try {
    decodedToken = await admin.auth().verifyIdToken(
        authHeader.split("Bearer ")[1],
    );
  } catch (error) {
    return {status: 401, error: "Invalid or expired token"};
  }

  const db = admin.firestore();
  const callerDoc = await db.collection("users").doc(decodedToken.uid).get();
  const callerData = callerDoc.exists ? callerDoc.data() : null;
  const role = callerData ? callerData.role : null;
  const isStaff = role === "admin" || role === "front-desk";
  const ownsStudent = callerData && callerData.studentId === studentId;

  if (!isStaff && !ownsStudent) {
    return {status: 403, error: "Forbidden"};
  }

  return {status: 200, uid: decodedToken.uid, role};
}

module.exports = {verifyStudentRequest};
