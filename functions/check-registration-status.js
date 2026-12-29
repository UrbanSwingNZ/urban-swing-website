const {onCall} = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

exports.checkRegistrationStatus = onCall(
    {
      region: "us-central1",
      cors: true,
      invoker: "public",
    },
    async (request) => {
      const email = normalizeEmail(request.data && request.data.email);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error("Please enter a valid email address.");
      }

      const db = admin.firestore();
      const [studentSnapshot, userSnapshot] = await Promise.all([
        db.collection("students").where("email", "==", email).limit(1).get(),
        db.collection("users").where("email", "==", email).limit(1).get(),
      ]);

      const hasStudent = !studentSnapshot.empty;
      const hasUser = !userSnapshot.empty;
      let status = "new";
      let studentData = null;

      if (hasStudent && hasUser) {
        status = "existing-complete";
      } else if (hasStudent) {
        status = "existing-incomplete";
        const student = studentSnapshot.docs[0];
        const data = student.data();
        studentData = {
          id: student.id,
          firstName: data.firstName || "",
          lastName: data.lastName || "",
          email: data.email || email,
        };
      } else if (hasUser) {
        status = "existing-complete";
      }

      let hasDuplicate = false;
      const firstName = String(
          request.data && request.data.firstName || "",
      ).trim();
      const lastName = String(
          request.data && request.data.lastName || "",
      ).trim();
      if (firstName && lastName) {
        const nameSnapshot = await db.collection("students")
            .where("firstName", "==", firstName)
            .where("lastName", "==", lastName)
            .limit(1)
            .get();
        hasDuplicate = !nameSnapshot.empty;
      }

      return {status, hasStudent, hasUser, hasDuplicate, studentData};
    },
);
