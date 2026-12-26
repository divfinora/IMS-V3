require("dotenv").config();

const {
  sequelize,
  User,
  Role,
} = require("./model/SQL_Model");

/* =====================================================
   SUPER ADMIN SEEDER
===================================================== */

const seedSuperAdmin = async () => {
  try {
    console.log("🚀 Super Admin seeding started...");

    /* ================= DATABASE CONNECTION ================= */

    await sequelize.authenticate();

    console.log("✅ Database connected successfully");

    /* ================= ENV VARIABLES ================= */

    const name = process.env.SUPER_ADMIN_NAME?.trim();

    const email = process.env.SUPER_ADMIN_EMAIL
      ?.trim()
      .toLowerCase();

    const password = process.env.SUPER_ADMIN_PASSWORD;

    /* ================= VALIDATION ================= */

    if (!name || !email || !password) {
      throw new Error(
        "Super Admin credentials missing in .env"
      );
    }

    if (
      password.length < 12 ||
      Buffer.byteLength(password) > 72
    ) {
      throw new Error(
        "Password must be at least 12 characters and maximum 72 bytes"
      );
    }

    /* ================= TRANSACTION ================= */

    await sequelize.transaction(async (transaction) => {

      // ================= CREATE DEFAULT ROLES =================

      const [superAdminRole] = await Role.findOrCreate({
        where: {
          name: "super_admin",
        },
        defaults: {
          name: "super_admin",
        },
        transaction,
      });

      await Role.findOrCreate({
        where: {
          name: "employee",
        },
        defaults: {
          name: "employee",
        },
        transaction,
      });

      console.log("✅ Default roles verified");

      // ================= LOCK ROLE =================

      await Role.findByPk(superAdminRole.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      // ================= CHECK EXISTING SUPER ADMIN =================

      const existingAdmin = await User.findOne({
        where: {
          role_id: superAdminRole.id,
        },
        attributes: [
          "id",
          "name",
          "email",
          "is_active",
        ],
        transaction,
      });

      if (existingAdmin) {
        console.log("ℹ️ Super Admin already exists");

        console.table([
          {
            id: existingAdmin.id,
            name: existingAdmin.name,
            email: existingAdmin.email,
            active: existingAdmin.is_active,
          },
        ]);

        return;
      }

      // ================= CHECK DUPLICATE EMAIL =================

      const emailExists = await User.findOne({
        where: {
          email,
        },
        attributes: ["id"],
        transaction,
      });

      if (emailExists) {
        throw new Error(
          "Email already registered with another user"
        );
      }

      // ================= CREATE SUPER ADMIN =================

      const superAdmin = await User.create(
        {
          name,
          email,

          // Existing User model automatically hashes password
          password,

          role_id: superAdminRole.id,

          branch_id: null,

          employee_code: null,

          designation: "Super Admin",

          department: null,

          sales: false,

          purchase: false,

          inventory: false,

          is_active: true,

          created_by: null,
        },
        {
          transaction,
        }
      );

      // ================= VERIFY PASSWORD =================

      const passwordValid =
        await superAdmin.validatePassword(password);

      if (!passwordValid) {
        throw new Error("Password verification failed");
      }

      console.log("✅ Password verified successfully");

      console.table([
        {
          id: superAdmin.id,
          name: superAdmin.name,
          email: superAdmin.email,
          role: "super_admin",
          branch_id: superAdmin.branch_id,
          active: superAdmin.is_active,
        },
      ]);
    });

    console.log("✅ Super Admin seeding completed successfully");

  } catch (error) {
    console.error(
      "❌ Super Admin seeding failed:",
      error.message
    );

    process.exitCode = 1;

  } finally {
    await sequelize.close();

    console.log("🔌 Database connection closed");
  }
};

seedSuperAdmin();