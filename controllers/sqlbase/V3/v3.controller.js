// const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const {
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
  const body = req.body;

  const personal = [
    "date_of_birth",
    "pan_number",
    "aadhaar_last4",
  ];

  const allowed = [
    "name",
    "email",
    "phone",
    "address",
    "department",
    "designation",
    "joining_date",
    "is_active",
    ...personal,
  ];

  const fields = Object.keys(body);

  check(
    fields.length &&
    fields.every((key) => allowed.includes(key)),
    "Invalid fields"
  );

  const roleId = await employeeRole();

  const result = await User.sequelize.transaction(
    async (transaction) => {

      const user = await findEmployee(
        req,
        transaction,
        roleId
      );

      const changes = {
        updated_by: req.user.id,
      };

      const updates = {};

      for (const key of fields) {
        const value = body[key];

        if (key === "is_active") {
          check(
            typeof value === "boolean",
            "Use true or false"
          );

          changes[key] = value;
          continue;
        }

        check(
          value === null || typeof value === "string",
          "Invalid " + key
        );

        if (key === "joining_date" && value !== null) {
          check(
            /^\d{4}-\d{2}-\d{2}$/.test(value) &&
            Number.isFinite(Date.parse(value)) &&
            new Date(value).toISOString().slice(0, 10) === value,
            "Invalid joining date"
          );
        }

        if (personal.includes(key)) {
          updates[key] = value;

        } else if (key === "email") {
          changes.email = text(value).toLowerCase();

        } else if (key === "name") {
          changes.name = text(value);

        } else {
          changes[key] = value;
        }
      }

      if (Object.keys(updates).length) {
        changes.employee_private = privateDetails(
          {
            ...readPrivate(user),
            ...updates,
          },
          user.employee_code
        );
      }

      await user.update(changes, { transaction });

      return employee(user);
    }
  );

  return res.status(200).json({
    success: true,
    message: "Employee updated successfully",
    employee: result,
  });
});