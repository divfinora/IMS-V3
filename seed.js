// require("dotenv").config();
// const sequelize = require("./config/sqlcon");

// const { Role, User } = require("./model/SQL_Model");
// const bcrypt = require("bcrypt");

// const seedSuperUsers = async () => {
//   try {
//     console.log("🚀 Super Users seeding started...");

//     await sequelize.authenticate();
//     console.log("✅ DB Connected");

//     const data = [
//       {
//         role: "super_sales_manager",
//         email: "sales@super.com",
//         password: "123456"
//       },
//       {
//         role: "super_inventory_manager",
//         email: "inventory@super.com",
//         password: "123456"
//       }
//     ];

//     for (const item of data) {

//       // ================= ROLE =================
//       let role = await Role.findOne({ where: { name: item.role } });

//       if (!role) {
//         role = await Role.create({ name: item.role });
//         console.log(`✅ Role created: ${item.role}`);
//       } else {
//         console.log(`⚠️ Role exists: ${item.role}`);
//       }

//       // ================= USER =================
//       const existingUser = await User.findOne({ where: { email: item.email } });

//       if (existingUser) {
//         console.log(`⚠️ User already exists: ${item.email}`);
//         continue;
//       }

//       const hashedPassword = await bcrypt.hash(item.password, 10);

//       await User.create({
//         name: item.role,
//         email: item.email,
//         password: hashedPassword,
//         role_id: role.id
//       });

//       console.log(`✅ User created: ${item.email}`);
//     }

//     console.log("🎉 DONE (No data harmed 😎)");

//   } catch (error) {
//     console.error("❌ Error:", error.message);
//   } finally {
//     await sequelize.close();
//   }
// };

// seedSuperUsers();

// const { ClientLedger } = require("./model/SQL_Model"); // path adjust karo
// const clients = [
//   { id: 114, branch_id: 7 },
//   { id: 117, branch_id: 7 },
//   { id: 230, branch_id: 11 },
//   { id: 316, branch_id: 15 },
//   { id: 320, branch_id: 15 },
//   { id: 437, branch_id: 19 },
//   { id: 438, branch_id: 19 },
//   { id: 524, branch_id: 23 },
//   { id: 525, branch_id: 23 },
//   { id: 622, branch_id: 27 },
//   { id: 624, branch_id: 27 },
//   { id: 731, branch_id: 31 },
//   { id: 732, branch_id: 31 },
//   { id: 813, branch_id: 35 },
//   { id: 814, branch_id: 35 },
//   { id: 906, branch_id: 8 },
// ];

// async function seedClientLedger() {
//   try {
//     const ledgerEntries = [];

//     for (const client of clients) {
//       for (let i = 0; i < 5; i++) {
//         ledgerEntries.push({
//           client_id: client.id,
//           branch_id: client.branch_id,
//           type: i % 2 === 0 ? "SALE" : "PAYMENT", // alternate SALE and PAYMENT
//           invoice_no: `INV-${client.branch_id}-${client.id}-${i + 1}`,
//           amount: Math.floor(Math.random() * 10000) + 100, // random 100-10000
//           remark: i % 2 === 0 ? "Invoice" : "Payment",
//           createdAt: new Date(),
//           updatedAt: new Date(),
//         });
//       }
//     }

//     await ClientLedger.bulkCreate(ledgerEntries);
//     console.log("Client ledger seeded successfully!");
//   } catch (error) {
//     console.error("Error seeding client ledger:", error);
//   }
// }

// // Run the seed
// seedClientLedger();

// require("dotenv").config();

// const sequelize = require("./config/sqlcon");
// const { Role, User } = require("./model/SQL_Model");

// const seedSuperAdmin = async () => {
//   try {
//     console.log("🚀 Super Admin seeding started...");

//     await sequelize.authenticate();
//     console.log("✅ DB Connected");

//     // ================= ROLE =================
//     let role = await Role.findOne({
//       where: { name: "super_admin" },
//     });

//     if (!role) {
//       role = await Role.create({
//         name: "super_admin",
//       });

//       console.log("✅ Role created: super_admin");
//     } else {
//       console.log("⚠️ Role already exists: super_admin");
//     }

//     // ================= USER =================
//     const email = "superadmin@erp.com";

//     const existingUser = await User.findOne({
//       where: { email },
//     });

//     if (existingUser) {
//       console.log(`⚠️ User already exists: ${email}`);
//       console.log("ℹ️ No duplicate user created.");
//       return;
//     }

//     await User.create({
//       name: "Super Admin",
//       email: "superadmin@erp.com",
//       password: "12345", // Auto hash hoga (beforeCreate hook)
//       role_id: role.id,
//       is_active: true,
//       is_profile_set: false,
//     });

//     console.log("=================================");
//     console.log("✅ Super Admin Created");
//     console.log("Email    : superadmin@erp.com");
//     console.log("Password : 12345");
//     console.log("Role     : super_admin");
//     console.log("=================================");
//   } catch (error) {
//     console.error("❌ Error:", error.message);
//   } finally {
//     await sequelize.close();
//   }
// };

// seedSuperAdmin();




// require("dotenv").config();

// const sequelize = require("./config/sqlcon");
// const { Role, User, Stock } = require("./model/SQL_Model");

// const seedInventoryManagersAndStock = async () => {
//   try {
//     console.log("🚀 Inventory Manager + Stock seeding started...");

//     await sequelize.authenticate();
//     console.log("✅ DB Connected");

//     // =====================================================
//     // INVENTORY MANAGER ROLE
//     // =====================================================

//     let role = await Role.findOne({
//       where: { name: "inventory_manager" },
//     });

//     if (!role) {
//       role = await Role.create({
//         name: "inventory_manager",
//       });

//       console.log("✅ Role created: inventory_manager");
//     } else {
//       console.log("⚠️ Role already exists: inventory_manager");
//     }

//     // =====================================================
//     // BRANCH DATA
//     // =====================================================

//     const branches = [
//       {
//         id: 2,
//         name: "vipul",
//         code: "417",
//         state: "hariyana",
//       },
//       {
//         id: 3,
//         name: "PatnaZero",
//         code: "847223",
//         state: "Bihar",
//       },
//     ];

//     // =====================================================
//     // STOCK DATA
//     // =====================================================

//     const stockData = [
//       // ================= BRANCH 2 =================
//       {
//         branch_id: 2,
//         item: "Laptop",
//         category: "Electronics",
//         quantity: 20,
//         rate: 50000,
//         sku: "BR2-LAP-001",
//         brand: "Dell",
//         type: "Laptop",
//         unit: "PCS",
//         gst_percent: 18,
//       },
//       {
//         branch_id: 2,
//         item: "Desktop Computer",
//         category: "Electronics",
//         quantity: 15,
//         rate: 40000,
//         sku: "BR2-DES-001",
//         brand: "HP",
//         type: "Desktop",
//         unit: "PCS",
//         gst_percent: 18,
//       },
//       {
//         branch_id: 2,
//         item: "Monitor",
//         category: "Electronics",
//         quantity: 30,
//         rate: 12000,
//         sku: "BR2-MON-001",
//         brand: "LG",
//         type: "Monitor",
//         unit: "PCS",
//         gst_percent: 18,
//       },

//       // ================= BRANCH 3 =================
//       {
//         branch_id: 3,
//         item: "Laptop",
//         category: "Electronics",
//         quantity: 10,
//         rate: 50000,
//         sku: "BR3-LAP-001",
//         brand: "Dell",
//         type: "Laptop",
//         unit: "PCS",
//         gst_percent: 18,
//       },
//       {
//         branch_id: 3,
//         item: "Desktop Computer",
//         category: "Electronics",
//         quantity: 10,
//         rate: 40000,
//         sku: "BR3-DES-001",
//         brand: "HP",
//         type: "Desktop",
//         unit: "PCS",
//         gst_percent: 18,
//       },
//       {
//         branch_id: 3,
//         item: "Monitor",
//         category: "Electronics",
//         quantity: 20,
//         rate: 12000,
//         sku: "BR3-MON-001",
//         brand: "LG",
//         type: "Monitor",
//         unit: "PCS",
//         gst_percent: 18,
//       },
//     ];

//     // =====================================================
//     // CREATE INVENTORY MANAGER FOR EACH BRANCH
//     // =====================================================

//     for (const branch of branches) {
//       console.log(`\n🏢 Processing Branch: ${branch.name} (${branch.id})`);

//       const email = `inventory.branch${branch.id}@erp.com`;

//       let user = await User.findOne({
//         where: { email },
//       });

//       if (!user) {
//         user = await User.create({
//           name: `${branch.name} Inventory Manager`,
//           email: email,
//           password: "12345",
//           role_id: role.id,
//           branch_id: branch.id,
//           is_active: true,
//           is_profile_set: false,
//         });

//         console.log(`✅ Inventory Manager created: ${email}`);
//       } else {
//         console.log(`⚠️ Inventory Manager already exists: ${email}`);
//       }

//       // ===================================================
//       // CREATE STOCK FOR THIS BRANCH
//       // ===================================================

//       const branchStocks = stockData.filter(
//         (stock) => stock.branch_id === branch.id
//       );

//       for (const stock of branchStocks) {
//         const existingStock = await Stock.findOne({
//           where: {
//             sku: stock.sku,
//           },
//         });

//         if (existingStock) {
//           console.log(`⚠️ Stock already exists: ${stock.sku}`);
//           continue;
//         }

//         await Stock.create({
//           ...stock,
//           owner_id: user.id,
//         });

//         console.log(
//           `✅ Stock created: ${stock.item} | Branch: ${branch.id}`
//         );
//       }
//     }

//     // =====================================================
//     // FINAL OUTPUT
//     // =====================================================

//     console.log("\n==============================================");
//     console.log("🎉 INVENTORY SEED COMPLETED");
//     console.log("==============================================");

//     console.log("\n🏢 Branch 2 - vipul");
//     console.log("📧 Email    : inventory.branch2@erp.com");
//     console.log("🔑 Password : 12345");
//     console.log("👤 Role     : inventory_manager");

//     console.log("\n🏢 Branch 3 - PatnaZero");
//     console.log("📧 Email    : inventory.branch3@erp.com");
//     console.log("🔑 Password : 12345");
//     console.log("👤 Role     : inventory_manager");

//     console.log("\n📦 Stock:");
//     console.log("Branch 2 → 3 stock items");
//     console.log("Branch 3 → 3 stock items");

//     console.log("==============================================");
//   } catch (error) {
//     console.error("❌ Seed Error:", error);
//   } finally {
//     await sequelize.close();
//   }
// };

// seedInventoryManagersAndStock();

// require("dotenv").config();

// const sequelize = require("./config/sqlcon");
// const { Role, User } = require("./model/SQL_Model");

// const seedSalesManagers = async () => {
//   try {
//     console.log("🚀 Sales Manager seeding started...");

//     await sequelize.authenticate();
//     console.log("✅ DB Connected");

//     // =====================================================
//     // SALES MANAGER ROLE
//     // =====================================================

//     let role = await Role.findOne({
//       where: { name: "sales_manager" },
//     });

//     if (!role) {
//       role = await Role.create({
//         name: "sales_manager",
//       });

//       console.log("✅ Role created: sales_manager");
//     } else {
//       console.log("⚠️ Role already exists: sales_manager");
//     }

//     // =====================================================
//     // BRANCH DATA
//     // =====================================================

//     const branches = [
//       {
//         id: 2,
//         name: "vipul",
//         code: "417",
//       },
//       {
//         id: 3,
//         name: "PatnaZero",
//         code: "847223",
//       },
//     ];

//     // =====================================================
//     // CREATE SALES MANAGER FOR EACH BRANCH
//     // =====================================================

//     for (const branch of branches) {
//       console.log(
//         `\n🏢 Processing Branch: ${branch.name} (${branch.id})`
//       );

//       const email = `sales.branch${branch.id}@erp.com`;

//       const existingUser = await User.findOne({
//         where: { email },
//       });

//       if (existingUser) {
//         console.log(`⚠️ Sales Manager already exists: ${email}`);
//         continue;
//       }

//       await User.create({
//         name: `${branch.name} Sales Manager`,
//         email: email,
//         password: "12345",
//         role_id: role.id,
//         branch_id: branch.id,
//         is_active: true,
//         is_profile_set: false,
//       });

//       console.log(`✅ Sales Manager created: ${email}`);
//     }

//     // =====================================================
//     // FINAL OUTPUT
//     // =====================================================

//     console.log("\n==============================================");
//     console.log("🎉 SALES MANAGER SEED COMPLETED");
//     console.log("==============================================");

//     console.log("\n🏢 Branch 2 - vipul");
//     console.log("📧 Email    : sales.branch2@erp.com");
//     console.log("🔑 Password : 12345");
//     console.log("👤 Role     : sales_manager");
//     console.log("🏢 Branch ID: 2");

//     console.log("\n🏢 Branch 3 - PatnaZero");
//     console.log("📧 Email    : sales.branch3@erp.com");
//     console.log("🔑 Password : 12345");
//     console.log("👤 Role     : sales_manager");
//     console.log("🏢 Branch ID: 3");

//     console.log("\n==============================================");
//   } catch (error) {
//     console.error("❌ Seed Error:", error);
//   } finally {
//     await sequelize.close();
//   }
// };

// seedSalesManagers();


require("dotenv").config();

const sequelize = require("./config/sqlcon");
const Branch = require("./model/SQL_Model/branch");
const BranchBankAccount = require("./model/SQL_Model/BranchBankAccount");

const seedBranchBanks = async () => {
  try {
    console.log("🚀 Branch Bank Accounts seeding started...");

    await sequelize.authenticate();
    console.log("✅ DB Connected");

    // =====================================================
    // BANK DATA
    // =====================================================

    const bankAccounts = [
      // ===================================================
      // BRANCH 2 - VIPUL
      // ===================================================

      {
        branch_id: 2,
        bank_name: "HDFC Bank",
        account_holder_name: "Vipul",
        account_number: "50100234567891",
        ifsc_code: "HDFC0001234",
        branch_name: "Shubhash Chowk",
        account_type: "CURRENT",
      },

      {
        branch_id: 2,
        bank_name: "State Bank of India",
        account_holder_name: "Vipul",
        account_number: "35200123456789",
        ifsc_code: "SBIN0004170",
        branch_name: "Shubhash Chowk",
        account_type: "SAVING",
      },

      // ===================================================
      // BRANCH 3 - PATNAZERO
      // ===================================================

      {
        branch_id: 3,
        bank_name: "ICICI Bank",
        account_holder_name: "PatnaZero",
        account_number: "001234567890",
        ifsc_code: "ICIC0008472",
        branch_name: "Patna",
        account_type: "CURRENT",
      },

      {
        branch_id: 3,
        bank_name: "Punjab National Bank",
        account_holder_name: "PatnaZero",
        account_number: "123456789012",
        ifsc_code: "PUNB0084720",
        branch_name: "Patna",
        account_type: "SAVING",
      },
    ];

    // =====================================================
    // INSERT BANK ACCOUNTS
    // =====================================================

    for (const bank of bankAccounts) {
      console.log(
        `\n🏦 Processing: ${bank.bank_name} | Branch ID: ${bank.branch_id}`
      );

      // Check branch
      const branch = await Branch.findByPk(bank.branch_id);

      if (!branch) {
        console.log(
          `❌ Branch not found: ${bank.branch_id}`
        );
        continue;
      }

      // Check duplicate account
      const existingAccount = await BranchBankAccount.findOne({
        where: {
          branch_id: bank.branch_id,
          account_number: bank.account_number,
        },
      });

      if (existingAccount) {
        console.log(
          `⚠️ Bank account already exists: ${bank.account_number}`
        );
        continue;
      }

      await BranchBankAccount.create(bank);

      console.log(
        `✅ Bank created: ${bank.bank_name} | ${bank.account_type}`
      );
    }

    // =====================================================
    // FINAL OUTPUT
    // =====================================================

    console.log("\n==============================================");
    console.log("🎉 BRANCH BANK SEED COMPLETED");
    console.log("==============================================");

    console.log("\n🏢 Branch 2 - vipul");
    console.log("🏦 HDFC Bank");
    console.log("🏦 State Bank of India");

    console.log("\n🏢 Branch 3 - PatnaZero");
    console.log("🏦 ICICI Bank");
    console.log("🏦 Punjab National Bank");

    console.log("\n==============================================");
  } catch (error) {
    console.error("❌ Seed Error:", error);
  } finally {
    await sequelize.close();
  }
};

seedBranchBanks();