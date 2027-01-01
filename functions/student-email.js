const admin = require("firebase-admin");
const {onCall, HttpsError} = require("firebase-functions/v2/https");

const normalize = (email) => typeof email === "string" ?
  email.trim().toLowerCase() : "";

exports.reconcileStudentEmail = onCall(
    {region: "us-central1", cors: true, invoker: "public"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Please sign in again.");
      }

      const uid = request.auth.uid;
      const authUser = await admin.auth().getUser(uid);
      const authEmail = normalize(authUser.email);
      const proposed = request.data && request.data.proposedEmail;
      const target = proposed === undefined ? authEmail : normalize(proposed);
      if (!authEmail || !target || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
        throw new HttpsError("invalid-argument",
            "Please enter a valid email address.");
      }
      if (proposed !== undefined &&
          (!request.auth.token.auth_time ||
           Date.now() / 1000 - request.auth.token.auth_time > 300)) {
        throw new HttpsError("failed-precondition",
            "Please confirm your password again.");
      }

      const db = admin.firestore();
      return db.runTransaction(async (transaction) => {
        const userRef = db.collection("users").doc(uid);
        const userSnapshot = await transaction.get(userRef);
        const user = userSnapshot.data();
        if (!userSnapshot.exists || user.role !== "student" ||
            user.deleted === true || typeof user.studentId !== "string" ||
            !user.studentId) {
          throw new HttpsError("failed-precondition",
              "Your student account could not be matched. " +
              "Please contact Urban Swing.");
        }
        const studentRef = db.collection("students").doc(user.studentId);
        const studentSnapshot = await transaction.get(studentRef);
        const student = studentSnapshot.data();
        if (!studentSnapshot.exists || student.deleted === true ||
            !normalize(user.email) ||
            normalize(user.email) !== normalize(student.email)) {
          throw new HttpsError("failed-precondition",
              "Your student account details do not match. " +
              "Please contact Urban Swing.");
        }
        const previous = normalize(user.email);
        if (proposed !== undefined && previous !== authEmail) {
          throw new HttpsError("failed-precondition",
              "Your account needs to be synchronized. " +
              "Sign in again before changing your email.");
        }
        if (previous !== authEmail && !authUser.emailVerified) {
          throw new HttpsError("failed-precondition",
              "Your email address must be verified before your profile " +
              "can be updated.",
              {reason: "email-not-verified"});
        }
        const changeRef = db.collection("studentEmailChanges").doc(uid);
        const changeSnapshot = await transaction.get(changeRef);
        const transitions = changeSnapshot.exists ?
          changeSnapshot.data().transitions : [];
        if (!Array.isArray(transitions)) {
          throw new HttpsError("failed-precondition",
              "Your email change history is invalid. " +
              "Please contact Urban Swing.");
        }
        if (proposed !== undefined) {
          const index = transitions.findIndex((entry) =>
            entry.oldEmail === previous && entry.newEmail === target);
          if (index < 0 && transitions.length >= 50) {
            throw new HttpsError("failed-precondition",
                "Your email change history is full. " +
                "Please contact Urban Swing.");
          }
          const change = {
            oldEmail: previous, newEmail: target, status: "pending",
          };
          if (index < 0) transitions.push(change);
          else transitions[index] = change;
          transaction.set(changeRef, {transitions});
          return {synchronized: false};
        }
        if (proposed === undefined && target !== previous) {
          const forward = transitions.findIndex((entry) =>
            entry.oldEmail === previous && entry.newEmail === authEmail &&
            entry.status === "pending");
          const recovery = transitions.findIndex((entry) =>
            entry.oldEmail === authEmail && entry.newEmail === previous &&
            entry.status === "completed");
          if (forward < 0 && recovery < 0) {
            throw new HttpsError("failed-precondition",
                "This email change could not be matched. " +
                "Please contact Urban Swing.");
          }
          const [students, users, links] = await Promise.all([
            transaction.get(db.collection("students")
                .where("email", "==", target)),
            transaction.get(db.collection("users")
                .where("email", "==", target)),
            transaction.get(db.collection("users")
                .where("studentId", "==", user.studentId)),
          ]);
          if (students.docs.some((doc) => doc.id !== user.studentId) ||
              users.docs.some((doc) => doc.id !== uid) ||
              links.docs.some((doc) => doc.id !== uid)) {
            throw new HttpsError("failed-precondition",
                "This account cannot be updated automatically. " +
                "Please contact Urban Swing.");
          }
          const index = forward >= 0 ? forward : recovery;
          transitions[index] = {
            ...transitions[index],
            status: forward >= 0 ? "completed" : "recovered",
          };
          transaction.set(changeRef, {transitions});
        }
        if (proposed === undefined && previous !== authEmail) {
          transaction.update(studentRef, {email: authEmail});
          transaction.update(userRef, {email: authEmail});
        }
        return {
          synchronized: proposed === undefined && previous !== authEmail,
        };
      });
    },
);
