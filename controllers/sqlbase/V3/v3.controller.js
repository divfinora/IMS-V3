// const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const { QueryTypes } = require("sequelize");

const {
  sequelize,
  Company,
  Branch,
  User,
  Role,
} = require("../../../model/SQL_Model");

const {
  uploadLogoToCloudinary,
  deleteCompanyLogo,
} = require("../../../middleware/companyLogoUpload");

const secret = process.env.IMS_V3_JWT_SECRET;

const issuer = "ims-sql-v3";

const keys = ["sales", "purchase", "inventory"];


/* =====================================================
   CONFIGURATION CHECK
===================================================== */

exports.configured = (req, res, next) => {
  res.set("Cache-Control", "no-store");

  if (
    !secret ||
    secret.length < 32 ||
    secret === process.env.JWT_SECRET
  ) {
    return res.status(503).json({
      error: "Configure a separate IMS_V3_JWT_SECRET",
    });
  }

  next();
};


/* =====================================================
   VALIDATION HELPERS
===================================================== */

function check(ok, message, status = 400) {
  if (!ok) {
    throw Object.assign(new Error(message), {
      status,
    });
  }
}


function text(value) {
  check(
    typeof value === "string" && value.trim(),
    "Required field missing"
  );

  return value.trim();
}


function id(value) {
  check(
    /^[1-9]\d*$/.test(String(value)) &&
      Number(value) <= 2147483647,
    "Invalid ID"
  );

  return Number(value);
}


/* =====================================================
   PERMISSION VALIDATION
===================================================== */

function permissions(p) {
  check(
    p &&
      typeof p === "object" &&
      !Array.isArray(p) &&
      Object.entries(p).every(
        ([key, value]) =>
          keys.includes(key) &&
          typeof value === "boolean"
      ),
    "Use true or false for sales, purchase and inventory"
  );

  return p;
}


/* =====================================================
   COMMON ERROR HANDLER
===================================================== */

function wrap(fn) {
  return async (req, res, next) => {
    try {
      req.body ??= {};

      await fn(req, res, next);

    } catch (error) {

      console.error("========== V3 ERROR ==========");
      console.error("Name:", error.name);
      console.error("Message:", error.message);
      console.error("DB Error:", error.original?.message);
      console.error("DB Code:", error.original?.code);
      console.error("Location:", error.stack?.split("\n")[1]);
      console.error("==============================");

      if (error.status) {
        return res.status(error.status).json({
          error: error.message,
        });
      }

      if (
        error.name === "SequelizeUniqueConstraintError"
      ) {
        return res.status(409).json({
          error: "Code or email already exists",
        });
      }

      if (
        error.name === "SequelizeValidationError"
      ) {
        return res.status(400).json({
          error: "Invalid details",
        });
      }

      return res.status(500).json({
        error: "Management request failed",
      });
    }
  };
}


/* =====================================================
   CHECK ACTIVE STORE AND COMPANY
===================================================== */

async function store(branchId) {

  const branch = await Branch.findOne({
    where: {
      id: id(branchId),
      status: "ACTIVE",
    },

    include: [
      {
        model: Company,
        as: "company",
        required: true,

        where: {
          status: "ACTIVE",
        },
      },
    ],
  });

  check(
    branch,
    "Store or company unavailable",
    403
  );

  return branch;
}


/* =====================================================
   EMPLOYEE RESPONSE FORMAT
===================================================== */

function employee(user) {
  return {
    id: user.id,

    name: user.name,

    email: user.email,

    branch_id: user.branch_id,

    employee_code: user.employee_code,

    designation: user.designation,

    is_active: user.is_active,

    permissions: {
      sales: user.sales,
      purchase: user.purchase,
      inventory: user.inventory,
    },
  };
}


/* =====================================================
   USER PROFILE AND ACCESS DETAILS
===================================================== */

async function profile(user) {

  const role = user.role?.name;

  check(
    user.is_active &&
      ["super_admin", "employee"].includes(role),
    "Access denied",
    403
  );

  const branch =
    role === "employee"
      ? await store(user.branch_id)
      : null;

  return {
    ...employee(user),

    role,

    company_id: branch?.company_id ?? null,

    branches: branch
      ? [branch.id]
      : ["ALL"],
  };
}


/* =====================================================
   1. SUPER ADMIN AND EMPLOYEE LOGIN
===================================================== */

exports.login = wrap(async (req, res) => {

  const { email, password } = req.body;

  /* ================= FIND USER ================= */

  const user = await User.findOne({
    where: {
      email: text(email).toLowerCase(),
    },

    include: ["role"],
  });

  /* ================= VERIFY PASSWORD ================= */

  check(
    user &&
      typeof password === "string" &&
      Buffer.byteLength(password) <= 72 &&
      (await user.validatePassword(password)),
    "Invalid email or password",
    401
  );

  /* ================= GET PROFILE ================= */

  const userProfile = await profile(user);

  /* ================= GENERATE JWT ================= */

  const token = jwt.sign(
    {
      id: user.id,
      issuedMs: Date.now(),
    },
    secret,
    {
      issuer,
      expiresIn: "8h",
    }
  );

  /* ================= UPDATE LAST LOGIN ================= */

  await user.update({
    last_login: new Date(),
  });

  /* ================= RESPONSE ================= */

  return res.status(200).json({
    token,
    user: userProfile,
  });
});


/* =====================================================
   2. V3 AUTHENTICATION MIDDLEWARE
===================================================== */

exports.auth = wrap(async (req, res, next) => {

  let data;

  try {

    const token =
      /^Bearer (\S+)$/.exec(
        req.headers.authorization || ""
      )?.[1];

    data = jwt.verify(
      token,
      secret,
      {
        issuer,
        algorithms: ["HS256"],
      }
    );

  } catch {

    return res.status(401).json({
      error: "Please login again",
    });
  }

  /* ================= FIND USER ================= */

  const user = await User.findByPk(data.id, {
    include: ["role"],
  });

  /* ================= PASSWORD CHANGE CHECK ================= */

  check(
    user &&
      (
        !user.password_changed_at ||
        data.issuedMs >=
          user.password_changed_at.getTime()
      ),
    "Login expired",
    401
  );

  /* ================= CURRENT PERMISSIONS ================= */

  req.user = await profile(user);

  next();
});


/* =====================================================
   3. CREATE COMPANY
===================================================== */

/* =====================================================
   3. CREATE COMPANY WITH CLOUDINARY LOGO
===================================================== */

exports.createCompany = wrap(async (req, res) => {

  const body = req.body;

  // SUPER ADMIN CHECK

  check(
    req.user?.role === "super_admin",
    "Only Super Admin can create company",
    403
  );

  // REQUIRED FIELDS

  const companyName = text(body.company_name);

  const companyCode = text(
    body.company_code
  ).toUpperCase();

  // REGISTERED ADDRESS

  const city = text(body.city);

  const state = text(body.state);

  const pincode = text(body.pincode);

  const country = text(body.country || "India");

  // PINCODE VALIDATION

  check(
    pincode.length <= 10,
    "Invalid pincode"
  );

  if (country.toLowerCase() === "india") {

    check(
      /^[1-9]\d{5}$/.test(pincode),
      "Enter valid 6 digit Indian pincode"
    );

  }

  // EMAIL

  const email = body.email
    ? text(body.email).toLowerCase()
    : null;

  // GST NUMBER

  const gstNumber = body.gst_number
    ? text(body.gst_number).toUpperCase()
    : null;

  // PAN NUMBER

  const panNumber = body.pan_number
    ? text(body.pan_number).toUpperCase()
    : null;

  // CHECK DUPLICATE COMPANY CODE

  const existingCompany = await Company.findOne({

    where: {
      company_code: companyCode,
    },

  });

  check(
    !existingCompany,
    "Company code already exists",
    409
  );

  // PREPARE COMPANY DETAILS

  const companyData = {

    company_name: companyName,

    company_code: companyCode,

    legal_name: body.legal_name || null,

    email,

    phone: body.phone || null,

    gst_number: gstNumber,

    pan_number: panNumber,

    address: body.address || null,

    city,

    state,

    pincode,

    country,

    status: "ACTIVE",

    created_by: req.user.id,

  };

  // VALIDATE BEFORE IMAGE UPLOAD

  await Company.build(companyData).validate();

  // LOGO VARIABLES

  let uploadedLogo = null;

  let company;

  // UPLOAD COMPANY LOGO

  if (req.file) {

    try {

      uploadedLogo = await uploadLogoToCloudinary(
        req.file.buffer
      );

    } catch (error) {

      console.error(
        "Company Logo Upload Failed:",
        error.message
      );

      return res.status(502).json({

        success: false,

        message: "Company logo upload failed",

      });

    }

  }

  // CREATE COMPANY

  try {

    company = await Company.create({

      ...companyData,

      logo: uploadedLogo?.secure_url ?? null,

      logo_public_id: uploadedLogo?.public_id ?? null,

    });

  } catch (error) {

    // REMOVE UNUSED CLOUDINARY IMAGE

    if (uploadedLogo?.public_id) {

      try {

        await deleteCompanyLogo(
          uploadedLogo.public_id
        );

      } catch (cleanupError) {

        console.error(
          "Company Logo Cleanup Failed:",
          cleanupError.message
        );

      }

    }

    throw error;

  }

  // SUCCESS RESPONSE

  return res.status(201).json({

    success: true,

    message: "Company created successfully",

    company,

    next_action: "CREATE_STORE",

  });

});


/* =====================================================
   4. GET ALL COMPANIES
===================================================== */

exports.companies = wrap(async (req, res) => {

  const companies = await Company.findAll({
    order: [
      ["id", "DESC"],
    ],
  });

  return res.status(200).json({
    companies,
  });
});


/* =====================================================
   5. CREATE STORE / BRANCH
===================================================== */

exports.createStore = wrap(async (req, res) => {

  const body = req.body;

const company_id = id(
  req.params.companyId ?? body.company_id
);

  /* ================= VERIFY COMPANY ================= */

  const companyExists = await Company.count({
    where: {
      id: company_id,
      status: "ACTIVE",
    },
  });

  check(
    companyExists,
    "Company unavailable",
    404
  );

  /* ================= STORE TYPE ================= */

  const type = body.type ?? "WAREHOUSE";

  const allowedTypes = [
    "WAREHOUSE",
    "RETAIL",
    "HEAD_OFFICE",
    "FRANCHISE",
  ];

  check(
    allowedTypes.includes(type),
    "Invalid type"
  );

  /* ================= CREATE STORE ================= */

  const branch = await Branch.create({

    company_id,

    name: text(body.name),

    code: text(body.code).toUpperCase(),

    location: text(body.location),

    state: text(body.state),

    type,

    address: body.address,

    city: body.city,

    pincode: body.pincode,

    gst_number: body.gst_number,

    contact_number: body.contact_number,

    email: body.email,

    status: "ACTIVE",

    created_by: req.user.id,
  });

  /* ================= RESPONSE ================= */

  return res.status(201).json({
    store: branch,
    next_action: "ADD_EMPLOYEE",
  });
});


/* =====================================================
   6. GET COMPANY WISE STORES
===================================================== */

exports.stores = wrap(async (req, res) => {

  const stores = await Branch.findAll({
    where: {
      company_id: id(req.params.companyId),
    },
  });

  return res.status(200).json({
    stores,
  });
});


/* =====================================================
   GET EMPLOYEE ROLE
===================================================== */

async function employeeRole() {

  const role = await Role.findOne({
    where: {
      name: "employee",
    },
  });

  check(
    role,
    "Seed employee role first",
    500
  );

  return role.id;
}


/* =====================================================
   7. CREATE EMPLOYEE
===================================================== */
// =====================================================
// EMPLOYEE PRIVATE DETAILS
// =====================================================

function privateDetails(body, code) {

  const dob = body.date_of_birth;
  const pan = body.pan_number;
  const last = body.aadhaar_last4;

  /* ================= AADHAAR CHECK ================= */

  check(
    body.aadhaar_number == null &&
    body.aadhar_number == null,
    "Use aadhaar_last4 only"
  );


  if (
    dob == null &&
    pan == null &&
    last == null
  ) {
    return null;
  }

  /* ================= DOB VALIDATION ================= */

  if (dob != null) {

    check(
      typeof dob === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(dob) &&
      Date.parse(dob) < Date.now() &&
      new Date(dob).toISOString().slice(0, 10) === dob,
      "Invalid DOB"
    );

  }

  /* ================= PAN VALIDATION ================= */

  check(
    pan == null ||
    (
      typeof pan === "string" &&
      /^[A-Z]{5}\d{4}[A-Z]$/i.test(pan)
    ),
    "Invalid PAN format"
  );

  /* ================= AADHAAR VALIDATION ================= */

  check(
    last == null ||
    (
      typeof last === "string" &&
      /^\d{4}$/.test(last)
    ),
    "Send only 4 digits"
  );

  /* ================= USER MODEL CHECK ================= */

  check(
    User.rawAttributes.employee_private,
    "Add employee_private to User model",
    503
  );

  /* ================= ENCRYPTION KEY ================= */

  const key = process.env.IMS_EMP_KEY;

  check(
    /^[a-f0-9]{64}$/i.test(key || ""),
    "Configure IMS_EMP_KEY",
    503
  );

  /* ================= ENCRYPT PRIVATE DATA ================= */

  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    Buffer.from(key, "hex"),
    iv
  );

  cipher.setAAD(Buffer.from(code));

  const data = JSON.stringify({

    date_of_birth: dob,

    pan_number: pan?.toUpperCase(),

    aadhaar_last4: last,

  });

  return Buffer.concat([

    iv,

    cipher.update(data, "utf8"),

    cipher.final(),

    cipher.getAuthTag(),

  ]).toString("base64");

}
exports.createEmployee = wrap(async (req, res) => {

  const body = req.body;

  /* ================= SUPER ADMIN ONLY ================= */

  check(
    req.user?.role === "super_admin",
    "Only Super Admin can create employees",
    403
  );

  /* ================= VERIFY STORE ================= */

  const branch = await store(
    req.params.branchId ?? body.branch_id
  );

  if (body.branch_id !== undefined) {
    check(
      id(body.branch_id) === branch.id,
      "Store mismatch",
      400
    );
  }

  /* ================= VERIFY COMPANY ================= */

  for (const companyId of [
    req.params.companyId,
    body.company_id,
  ]) {

    if (companyId !== undefined) {
      check(
        branch.company_id === id(companyId),
        "Store not found in this company",
        404
      );
    }

  }

  /* ================= VALIDATE PERMISSIONS ================= */

  const permission = permissions(
    body.permissions === undefined
      ? {}
      : body.permissions
  );

  /* ================= VALIDATE PASSWORD ================= */

  check(
    typeof body.password === "string" &&
      body.password.length >= 12 &&
      Buffer.byteLength(body.password) <= 72,
    "Password needs 12+ characters, max 72 bytes"
  );

  /* ================= AUTO GENERATE EMPLOYEE CODE ================= */

  let employeeCode;

  do {

    const [rows] = await User.sequelize.query(
      "SELECT nextval('public.v3_emp_seq') AS n"
    );

    employeeCode =
      "EMP" + String(rows[0].n).padStart(3, "0");

  } while (

    await User.count({
      where: {
        employee_code: employeeCode,
      },
    })

  );

  /* ================= CREATE EMPLOYEE ================= */

  const user = await User.create({

    /* ================= BASIC INFORMATION ================= */

    name: text(body.name),

    email: text(body.email).toLowerCase(),

    // Existing User model automatically hashes password
    password: body.password,

    phone: body.phone,

    address: body.address,

    /* ================= AUTO EMPLOYEE CODE ================= */

    employee_code: employeeCode,

    /* ================= PERSONAL INFORMATION ================= */

    // Date of Birth, PAN and Aadhaar last 4 digits
    employee_private: privateDetails(
      body,
      employeeCode
    ),

    /* ================= PROFESSIONAL INFORMATION ================= */

    designation: body.designation,

    department: body.department,

    joining_date: body.joining_date,

    /* ================= AUTOMATIC EMPLOYEE ROLE ================= */

    role_id: await employeeRole(),

    /* ================= STORE ASSIGNMENT ================= */

    branch_id: branch.id,

    /* ================= AUDIT DETAILS ================= */

    created_by: req.user.id,

    /* ================= RESPONSIBILITIES ================= */

    sales: permission.sales ?? false,

    purchase: permission.purchase ?? false,

    inventory: permission.inventory ?? false,

    /* ================= ACCOUNT STATUS ================= */

    is_active: true,

  });

  /* ================= RESPONSE ================= */

  return res.status(201).json({
    success: true,
    message: "Employee created successfully",
    employee: employee(user),
  });

});


/* =====================================================
   8. GET STORE WISE EMPLOYEES
===================================================== */

exports.employees = wrap(async (req, res) => {

  const rows = await User.findAll({

    where: {
      branch_id: id(req.params.branchId),

      role_id: await employeeRole(),
    },

    attributes: [
      "id",
      "name",
      "email",
      "branch_id",
      "employee_code",
      "designation",
      "is_active",
      "sales",
      "purchase",
      "inventory",
    ],
  });

  return res.status(200).json({
    employees: rows.map(employee),
  });
});


/* =====================================================
   9. UPDATE EMPLOYEE RESPONSIBILITIES
===================================================== */

// Update Employee Permissions
exports.updatePermissions = wrap(async (req, res) => {
  const permission = permissions(req.body.permissions);

  check(
    Object.keys(permission).length,
    "No changes"
  );

  const [count, rows] = await User.update(
    {
      ...permission,
      updated_by: req.user.id,
    },
    {
      where: {
        id: id(req.params.userId),
        branch_id: id(req.params.branchId),
        role_id: await employeeRole(),
      },
      returning: true,
    }
  );

  check(
    count,
    "Employee not found in this store",
    404
  );

  return res.status(200).json({
    employee: employee(rows[0]),
  });
});


// Decrypt Employee Private Details
function readPrivate(user) {
  if (!user.employee_private) return {};

  const key = process.env.IMS_EMP_KEY;

  check(
    /^[a-f0-9]{64}$/i.test(key || ""),
    "Configure IMS_EMP_KEY",
    503
  );

  try {
    const buffer = Buffer.from(
      user.employee_private,
      "base64"
    );

    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      Buffer.from(key, "hex"),
      buffer.subarray(0, 12)
    );

    decipher.setAAD(Buffer.from(user.employee_code));
    decipher.setAuthTag(buffer.subarray(-16));

    const decrypted = Buffer.concat([
      decipher.update(buffer.subarray(12, -16)),
      decipher.final(),
    ]);

    return JSON.parse(decrypted.toString("utf8"));

  } catch {
    check(
      false,
      "Cannot read employee details. Check original key",
      503
    );
  }
}


// Find Employee
async function findEmployee(req, transaction, roleId) {
  check(
    req.user?.role === "super_admin",
    "Super Admin only",
    403
  );

  const user = await User.findOne({
    where: {
      id: id(req.params.userId),
      branch_id: id(req.params.branchId),
      role_id: roleId ?? await employeeRole(),
    },

    attributes: {
      exclude: ["password", "secure_password"],
    },

    transaction,
    lock: !!transaction,
  });

  check(
    user,
    "Employee not found in this store",
    404
  );

  return user;
}


// Get Single Employee Details
exports.getEmployee = wrap(async (req, res) => {
  const user = await findEmployee(req);

  const info = readPrivate(user);

  return res.status(200).json({
    success: true,

    employee: {
      ...employee(user),

      phone: user.phone,
      address: user.address,
      department: user.department,
      joining_date: user.joining_date,

      date_of_birth: info.date_of_birth ?? null,

      pan_masked: info.pan_number
        ? "******" + info.pan_number.slice(-4)
        : null,

      aadhaar_last4: info.aadhaar_last4 ?? null,

      created_by: user.created_by,
      updated_by: user.updated_by,
    },
  });
});


// Update Employee Details
exports.updateEmployee = wrap(async (req, res) => {
  check(
    req.user?.role === "super_admin" &&
      req.user.is_active !== false,
    "Super Admin only",
    403
  );

  const body = req.body;

  check(
    body &&
      typeof body === "object" &&
      !Array.isArray(body),
    "Invalid request body"
  );

  const allowed = [
    "phone",
    "password",
    "permissions",
    "is_active",
  ];

  const fields = Object.keys(body);

  check(
    fields.length &&
      fields.every((key) => allowed.includes(key)),
    "Invalid fields"
  );

  check(
    !fields.includes("is_active") ||
      fields.length === 1,
    "Account status must be updated separately"
  );

  const changes = {
    updated_by: req.user.id,
  };

  // UPDATE PHONE

  if (fields.includes("phone")) {
    check(
      body.phone === null ||
        typeof body.phone === "string",
      "Invalid phone number"
    );

    const phone = body.phone?.trim() || null;

    check(
      phone === null || phone.length <= 20,
      "Phone number is too long"
    );

    changes.phone = phone;
  }

  // UPDATE PERMISSIONS

  if (fields.includes("permissions")) {
    const permission = permissions(body.permissions);

    check(
      Object.keys(permission).length > 0,
      "No permissions supplied"
    );

    Object.assign(changes, permission);
  }

  // UPDATE PASSWORD

  if (fields.includes("password")) {
    check(
      typeof body.password === "string" &&
        body.password.trim().length > 0 &&
        Array.from(body.password).length >= 12 &&
        Buffer.byteLength(body.password, "utf8") <= 72,
      "Password needs 12+ characters, max 72 bytes"
    );

    changes.password = body.password;
  }

  // UPDATE ACCOUNT STATUS

  if (fields.includes("is_active")) {
    check(
      typeof body.is_active === "boolean",
      "Use true or false for account status"
    );

    changes.is_active = body.is_active;
  }

  const roleId = await employeeRole();

  const result = await User.sequelize.transaction(
    async (transaction) => {
      const user = await findEmployee(
        req,
        transaction,
        roleId
      );

      if (fields.includes("password")) {
        changes.password_changed_at = new Date();
      }

      await user.update(changes, {
        transaction,
        hooks: true,
      });

      return {
        ...employee(user),
        phone: user.phone,
      };
    }
  );

  return res.status(200).json({
    success: true,
    message: "Employee updated successfully",
    employee: result,
  });
});

// =====================================================
// EMPLOYEE COMPANY DASHBOARD
// =====================================================

exports.getDashboard = wrap(async (req, res) => {

  const { QueryTypes } = require("sequelize");

  const sequelize = User.sequelize;

  const user = req.user;

  // =====================================================
  // VALIDATE LOGIN
  // =====================================================

  check(
    user && user.is_active,
    "Unauthorized access",
    401
  );

  check(
    user.role === "employee",
    "Only employees can access this dashboard",
    403
  );

  check(
    user.company_id && user.branch_id,
    "Company or store not assigned",
    403
  );

  // =====================================================
  // GET LOGGED IN USER COMPANY AND STORE
  // =====================================================

  const branch = await Branch.findOne({

    where: {
      id: user.branch_id,
      company_id: user.company_id,
      status: "ACTIVE",
    },

    include: [
      {
        model: Company,
        as: "company",
        required: true,

        where: {
          id: user.company_id,
          status: "ACTIVE",
        },

        attributes: [
          "id",
          "company_name",
          "company_code",
          "logo",
          "city",
          "state",
          "status",
        ],
      },
    ],
  });

  check(
    branch,
    "Company or store unavailable",
    403
  );

  const branch_id = branch.id;

  const permissions = user.permissions || {};

  // =====================================================
  // DASHBOARD VARIABLES
  // =====================================================

  let inventory = null;
  let sales = null;
  let purchase = null;
  let stockStatus = null;
  let inventoryChart = [];

  // =====================================================
  // INVENTORY OVERVIEW
  // =====================================================

  if (permissions.inventory === true) {

    const [stock] = await sequelize.query(
      `
      SELECT

        COALESCE(
          ROUND(
            SUM(
              COALESCE(
                quantity::numeric * rate::numeric,
                value::numeric
              )
            ) FILTER (WHERE quantity > 0),
            2
          ),
          0
        ) AS inventory_value,

        COUNT(*)::int AS total_items,

        COUNT(*) FILTER (
          WHERE quantity > 10
        )::int AS in_stock,

        COUNT(*) FILTER (
          WHERE quantity > 0
          AND quantity <= 10
        )::int AS low_stock,

        COUNT(*) FILTER (
          WHERE COALESCE(quantity, 0) <= 0
        )::int AS out_of_stock

      FROM public.stocks

      WHERE branch_id = :branch_id

      AND status = 'GOOD'
      `,
      {
        replacements: { branch_id },
        type: QueryTypes.SELECT,
      }
    );

    inventory = {
      inventory_value: Number(stock.inventory_value),
      total_items: stock.total_items,
    };

    // =====================================================
    // STOCK STATUS DONUT CHART
    // =====================================================

    const total = stock.total_items;

    const percentage = (value) => {
      return total > 0
        ? Number(((value / total) * 100).toFixed(2))
        : 0;
    };

    stockStatus = {

      in_stock: {
        count: stock.in_stock,
        percentage: percentage(stock.in_stock),
      },

      low_stock: {
        count: stock.low_stock,
        percentage: percentage(stock.low_stock),
      },

      out_of_stock: {
        count: stock.out_of_stock,
        percentage: percentage(stock.out_of_stock),
      },
    };

    // =====================================================
    // WEEKLY INVENTORY MANAGEMENT CHART
    // =====================================================

    inventoryChart = await sequelize.query(
      `
      WITH weeks AS (

        SELECT
          i + 1 AS week_number,

          (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          - 27 + (i * 7) AS start_date

        FROM generate_series(0, 3) AS g(i)

      )

      SELECT

        CONCAT('Week ', w.week_number) AS week,

        w.start_date,

        w.start_date + 6 AS end_date,

        COALESCE(
          SUM(m.quantity) FILTER (
            WHERE m.type = 'IN'
          ),
          0
        ) AS stock_in,

        COALESCE(
          SUM(m.quantity) FILTER (
            WHERE m.type IN ('OUT', 'SALE')
          ),
          0
        ) AS stock_out

      FROM weeks w

      LEFT JOIN public.stock_movements m

        ON m.branch_id = :branch_id

        AND m.created_at >= (
          w.start_date::timestamp
          AT TIME ZONE 'Asia/Kolkata'
        )

        AND m.created_at < (
          (w.start_date + 7)::timestamp
          AT TIME ZONE 'Asia/Kolkata'
        )

      GROUP BY
        w.week_number,
        w.start_date

      ORDER BY w.week_number ASC
      `,
      {
        replacements: { branch_id },
        type: QueryTypes.SELECT,
      }
    );
  }

  // =====================================================
  // SALES OVERVIEW
  // =====================================================

  if (permissions.sales === true) {

    const [orders] = await sequelize.query(
      `
      SELECT

        COUNT(*)::int AS total_orders,

        COUNT(*) FILTER (
          WHERE status = 'pending'
        )::int AS pending_orders,

        COUNT(*) FILTER (
          WHERE status IN (
            'dispatched',
            'invoiced',
            'completed'
          )
        )::int AS completed_orders,

        COUNT(*) FILTER (
          WHERE status = 'cancelled'
        )::int AS cancelled_orders

      FROM public.v3_sales_orders

      WHERE branch_id = :branch_id
      `,
      {
        replacements: { branch_id },
        type: QueryTypes.SELECT,
      }
    );

    sales = {
      total_orders: orders.total_orders,
      pending_orders: orders.pending_orders,
      completed_orders: orders.completed_orders,
      cancelled_orders: orders.cancelled_orders,
      sales_returns: null,
    };
  }

  // =====================================================
  // PURCHASE OVERVIEW
  // =====================================================

  if (permissions.purchase === true) {

    purchase = {
      pending_orders: null,
      received_orders: null,
      purchase_returns: null,
    };
  }

  // =====================================================
  // FINAL DASHBOARD RESPONSE
  // =====================================================

  return res.status(200).json({

    success: true,

    message: "Dashboard fetched successfully",

    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      employee_code: user.employee_code,
      designation: user.designation,
    },

    company: {
      id: branch.company.id,
      company_name: branch.company.company_name,
      company_code: branch.company.company_code,
      logo: branch.company.logo,
      city: branch.company.city,
      state: branch.company.state,
      status: branch.company.status,
    },

    store: {
      id: branch.id,
      name: branch.name,
      code: branch.code,
      location: branch.location,
      state: branch.state,
      type: branch.type,
      status: branch.status,
    },

    permissions,

    dashboard: {
      inventory,
      sales,
      purchase,
      stock_status: stockStatus,
      inventory_chart: inventoryChart,
    },

  });

});

// =====================================================
// INVENTORY DASHBOARD
// =====================================================

exports.getInventory = async (req, res) => {

  try {

    const user = req.user;

    // =====================================================
    // VALIDATE LOGIN
    // =====================================================

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Please login again",
      });
    }


    // =====================================================
    // CHECK INVENTORY PERMISSION
    // =====================================================

    if (
      user.role !== "employee" ||
      !user.is_active ||
      user.permissions?.inventory !== true
    ) {
      return res.status(403).json({
        success: false,
        message: "Inventory access denied",
      });
    }


    // =====================================================
    // GET LOGGED IN USER COMPANY AND STORE
    // =====================================================

    const company_id = user.company_id;
    const branch_id = user.branch_id;

    if (!company_id || !branch_id) {
      return res.status(403).json({
        success: false,
        message: "Company or store not assigned",
      });
    }


    // =====================================================
    // VERIFY STORE AND COMPANY
    // =====================================================

    const branch = await Branch.findOne({

      where: {
        id: branch_id,
        company_id,
        status: "ACTIVE",
      },

      include: [
        {
          model: Company,
          as: "company",
          required: true,

          where: {
            id: company_id,
            status: "ACTIVE",
          },

          attributes: [
            "id",
            "company_name",
            "company_code",
            "logo",
          ],
        },
      ],
    });

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Store or company unavailable",
      });
    }


    // =====================================================
    // SEARCH AND FILTERS
    // =====================================================

    const {
      search = "",
      category = "",
      status = "all",
      from = "",
      to = "",
    } = req.query;

    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 1000000 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination",
      });
    }

    const offset = (page - 1) * limit;

    if (
      [search, category, status, from, to].some(
        value => typeof value !== "string"
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid filters",
      });
    }

    if (
      ![
        "all",
        "in_stock",
        "low_stock",
        "out_of_stock",
      ].includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid stock status",
      });
    }


    // =====================================================
    // VALIDATE DATE FILTER
    // =====================================================

    function validDate(value) {
      return (
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value
      );
    }

    if (
      (from && !validDate(from)) ||
      (to && !validDate(to)) ||
      (from && to && from > to)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid date range. Use YYYY-MM-DD",
      });
    }


    // =====================================================
    // COMMON WHERE CONDITION
    // =====================================================

    let where = `
      WHERE branch_id = :branch_id
      AND status = 'GOOD'
    `;

    const replacements = {
      branch_id,
      limit,
      offset,
    };


    // =====================================================
    // SEARCH BY ITEM / SKU / CATEGORY / HSN / GRN
    // =====================================================

    if (search.trim()) {

      where += `
        AND (
          item ILIKE :search
          OR sku ILIKE :search
          OR item_code ILIKE :search
          OR category ILIKE :search
          OR brand ILIKE :search
          OR hsn ILIKE :search
          OR grn ILIKE :search
        )
      `;

      replacements.search = `%${search.trim()}%`;
    }


    // =====================================================
    // CATEGORY FILTER
    // =====================================================

    if (category.trim()) {

      where += `
        AND LOWER(category) = LOWER(:category)
      `;

      replacements.category = category.trim();
    }


    // =====================================================
    // LOW STOCK LIMIT
    // =====================================================

    const lowLimit = `
      CASE
        WHEN min_stock_level > 0
        THEN min_stock_level
        ELSE 10
      END
    `;


    // =====================================================
    // STOCK STATUS FILTER
    // =====================================================

    if (status === "in_stock") {

      where += `
        AND quantity > (${lowLimit})
      `;

    } else if (status === "low_stock") {

      where += `
        AND quantity > 0
        AND quantity <= (${lowLimit})
      `;

    } else if (status === "out_of_stock") {

      where += `
        AND COALESCE(quantity, 0) <= 0
      `;

    }


    // =====================================================
    // DATE FILTER
    // =====================================================

    if (from) {

      where += `
        AND created_at >= (
          CAST(:from AS DATE)::timestamp
          AT TIME ZONE 'Asia/Kolkata'
        )
      `;

      replacements.from = from;
    }

    if (to) {

      where += `
        AND created_at < (
          (CAST(:to AS DATE) + 1)::timestamp
          AT TIME ZONE 'Asia/Kolkata'
        )
      `;

      replacements.to = to;
    }


    // =====================================================
    // INVENTORY SUMMARY CARDS
    // =====================================================

    const [summary] = await sequelize.query(
      `
      SELECT

        COUNT(*)::int AS total_items,

        COUNT(
          DISTINCT NULLIF(TRIM(sku), '')
        )::int AS total_skus,

        COALESCE(
          SUM(quantity),
          0
        ) AS total_quantity,

        COALESCE(
          ROUND(
            SUM(
              COALESCE(
                quantity::numeric * rate::numeric,
                value::numeric
              )
            ) FILTER (
              WHERE quantity > 0
            ),
            2
          ),
          0
        ) AS total_stock_value,

        COUNT(*) FILTER (
          WHERE quantity > (${lowLimit})
        )::int AS in_stock,

        COUNT(*) FILTER (
          WHERE quantity > 0
          AND quantity <= (${lowLimit})
        )::int AS low_stock,

        COUNT(*) FILTER (
          WHERE COALESCE(quantity, 0) <= 0
        )::int AS out_of_stock

      FROM public.stocks

      ${where}
      `,
      {
        replacements,
        type: QueryTypes.SELECT,
      }
    );


    // =====================================================
    // GET INVENTORY ITEMS LIST
    // =====================================================

    const items = await sequelize.query(
      `
      SELECT

        id,

        item AS item_name,

        item_code,

        sku,

        category,

        sub_category,

        brand,

        model_no,

        quantity,

        unit,

        hsn,

        grn,

        batch_no,

        rate AS price_per_piece,

        ROUND(
          COALESCE(
            quantity::numeric * rate::numeric,
            value::numeric
          ),
          2
        ) AS costing,

        aging,

        min_stock_level,

        rack_no,

        location,

        created_at,

        updated_at,

        CASE

          WHEN COALESCE(quantity, 0) <= 0
          THEN 'out_of_stock'

          WHEN quantity <= (${lowLimit})
          THEN 'low_stock'

          ELSE 'in_stock'

        END AS stock_status

      FROM public.stocks

      ${where}

      ORDER BY created_at DESC, id DESC

      LIMIT :limit

      OFFSET :offset
      `,
      {
        replacements,
        type: QueryTypes.SELECT,
      }
    );


    // =====================================================
    // GET CATEGORY DROPDOWN
    // =====================================================

    const categories = await sequelize.query(
      `
      SELECT DISTINCT category

      FROM public.stocks

      WHERE branch_id = :branch_id

      AND status = 'GOOD'

      AND category IS NOT NULL

      AND TRIM(category) <> ''

      ORDER BY category ASC
      `,
      {
        replacements: { branch_id },
        type: QueryTypes.SELECT,
      }
    );


    // =====================================================
    // FINAL RESPONSE
    // =====================================================

    return res.status(200).json({

      success: true,

      message: "Inventory fetched successfully",


      // LOGGED IN USER

      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        designation: user.designation,
        employee_code: user.employee_code,
      },


      // CURRENT COMPANY

      company: {
        id: branch.company.id,
        company_name: branch.company.company_name,
        company_code: branch.company.company_code,
        logo: branch.company.logo,
      },


      // CURRENT STORE

      store: {
        id: branch.id,
        name: branch.name,
        code: branch.code,
        location: branch.location,
        state: branch.state,
        type: branch.type,
        status: branch.status,
      },


      // USER PERMISSIONS

      permissions: user.permissions,


      // INVENTORY CARDS

      summary: {
        total_skus: Number(summary.total_skus),

        total_items: Number(summary.total_items),

        total_quantity: Number(summary.total_quantity),

        total_stock_value: Number(
          summary.total_stock_value
        ),

        in_stock: Number(summary.in_stock),

        low_stock: Number(summary.low_stock),

        out_of_stock: Number(summary.out_of_stock),
      },


      // FILTER DROPDOWN

      filters: {
        categories: categories.map(
          (row) => row.category
        ),

        stock_status: [
          "all",
          "in_stock",
          "low_stock",
          "out_of_stock",
        ],
      },


      // INVENTORY TABLE

      items,


      // PAGINATION

      pagination: {
        page,

        limit,

        total_items: Number(summary.total_items),

        total_pages: Math.ceil(
          Number(summary.total_items) / limit
        ),

        has_next_page:
          page * limit < Number(summary.total_items),

        has_previous_page: page > 1,
      },

    });

  } catch (error) {

    console.error(
      "INVENTORY DASHBOARD ERROR:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message: "Failed to fetch inventory",
    });

  }

};
