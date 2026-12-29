const {
  InventoryIn,
  sequelize,
} = require("../../../model/SQL_Model");

const {
  Op,
  ValidationError,
  UniqueConstraintError,
} = require("sequelize");

const generateInventoryInNumber = require(
  "../../../utils/generateInventoryInNumber"
);

// =====================================================
// ALLOWED PRODUCT FIELDS
// =====================================================

const allowedFields = [

  // BASIC INFORMATION

  "category",
  "subCategory",
  "productName",
  "productCode",
  "brand",
  "hsnCode",

  // TECHNICAL SPECIFICATIONS

  "materialGrade",
  "color",
  "insulationSheath",
  "type",
  "conductor",
  "corePair",
  "size",
  "voltageGrade",
  "standardIS",
  "typicalPackingLength",

  // USAGE AND IDENTIFICATION

  "usage",
  "typicalApplication",
  "itemDescription",

  // RECEIVING INFORMATION

  "quantity",
  "uom",
  "inDate",

];

// =====================================================
// CUSTOM VALIDATION ERROR
// =====================================================

const validationError = (message) => {

  const error = new Error(message);

  error.statusCode = 400;

  return error;

};

// =====================================================
// GET AUTHENTICATED USER CONTEXT
// =====================================================

const getUserContext = (req) => {

  const user = req.user;

  if (
    !user ||
    user.id === undefined ||
    user.id === null ||
    user.company_id === undefined ||
    user.company_id === null ||
    user.branch_id === undefined ||
    user.branch_id === null
  ) {
    return null;
  }

  return {

    userId: String(user.id),

    companyId: String(user.company_id),

    branchId: String(user.branch_id),

  };

};

// =====================================================
// COMPANY AND BRANCH FILTER
// =====================================================

const getScope = (context) => {

  return {

    companyId: context.companyId,

    branchId: context.branchId,

  };

};

// =====================================================
// VALIDATE UUID
// =====================================================

const isValidUUID = (id) => {

  return (

    typeof id === "string" &&

    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      id
    )

  );

};

// =====================================================
// GET CURRENT INDIAN DATE
// =====================================================

const getCurrentDate = () => {

  const parts = new Intl.DateTimeFormat(
    "en-GB",
    {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }
  ).formatToParts(new Date());

  const dateParts = {};

  parts.forEach((part) => {

    dateParts[part.type] = part.value;

  });

  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;

};

// =====================================================
// VALIDATE DATE
// =====================================================

const isValidDate = (value) => {

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(
    `${value}T00:00:00.000Z`
  );

  return (

    !Number.isNaN(date.getTime()) &&

    date.toISOString().slice(0, 10) === value

  );

};

// =====================================================
// PREPARE ALLOWED DATA
// =====================================================

const getAllowedFields = (body) => {

  const data = {};

  allowedFields.forEach((field) => {

    if (
      !Object.prototype.hasOwnProperty.call(
        body,
        field
      )
    ) {
      return;
    }

    const value = body[field];

    // QUANTITY HANDLED SEPARATELY

    if (field === "quantity") {

      data[field] = value;

      return;

    }

    // OPTIONAL EMPTY VALUES

    if (value === null) {

      data[field] = null;

      return;

    }

    // VALIDATE TEXT FIELDS

    if (typeof value !== "string") {

      throw validationError(
        `${field} must be a string`
      );

    }

    data[field] = value.trim() || null;

  });

  return data;

};

// =====================================================
// VALIDATE INVENTORY IN DATA
// =====================================================

const validateInventoryInData = (data) => {

  // CATEGORY

  if (
    typeof data.category !== "string" ||
    !data.category.trim()
  ) {
    throw validationError(
      "Category is required"
    );
  }

  // PRODUCT NAME

  if (
    typeof data.productName !== "string" ||
    !data.productName.trim()
  ) {
    throw validationError(
      "Product name is required"
    );
  }

  // PRODUCT CODE

  if (
    typeof data.productCode !== "string" ||
    !data.productCode.trim()
  ) {
    throw validationError(
      "Product code is required"
    );
  }

  // QUANTITY TYPE

  if (
    typeof data.quantity !== "number" &&
    typeof data.quantity !== "string"
  ) {
    throw validationError(
      "Valid quantity is required"
    );
  }

  // QUANTITY FORMAT
  // MAXIMUM 13 INTEGER DIGITS
  // MAXIMUM 3 DECIMAL PLACES

  const quantity = String(
    data.quantity
  ).trim();

  if (
    !/^\d{1,13}(\.\d{1,3})?$/.test(quantity) ||
    Number(quantity) <= 0
  ) {
    throw validationError(
      "Quantity must be positive with maximum 3 decimal places"
    );
  }

  // PRESERVE DECIMAL PRECISION

  data.quantity = quantity;

  // UOM

  if (
    typeof data.uom !== "string" ||
    !data.uom.trim()
  ) {
    throw validationError(
      "Unit of measurement is required"
    );
  }

  // HSN CODE

  if (
    data.hsnCode &&
    !/^[0-9]{4,8}$/.test(data.hsnCode)
  ) {
    throw validationError(
      "HSN code must contain 4 to 8 digits"
    );
  }

  // INVENTORY IN DATE

  if (!isValidDate(data.inDate)) {

    throw validationError(
      "Valid inventory in date is required"
    );

  }

  // FUTURE DATE VALIDATION

  if (data.inDate > getCurrentDate()) {

    throw validationError(
      "Inventory in date cannot be in the future"
    );

  }

};

// =====================================================
// FORMAT INVENTORY IN RESPONSE
// =====================================================

const formatInventoryIn = (record) => {

  const data = record.toJSON();

  // NORMALIZE TIMESTAMPS

  data.createdAt =
    data.createdAt ?? data.created_at;

  data.updatedAt =
    data.updatedAt ?? data.updated_at;

  delete data.created_at;

  delete data.updated_at;

  // KEEP QUANTITY AS DECIMAL STRING
  // TO PRESERVE PRECISION

  data.quantity = String(data.quantity);

  return data;

};

// =====================================================
// ERROR RESPONSE HANDLER
// =====================================================

const handleError = (
  res,
  error,
  defaultMessage
) => {

  console.error(defaultMessage, error);

  // CUSTOM VALIDATION ERROR

  if (error.statusCode === 400) {

    return res.status(400).json({

      success: false,

      message: error.message,

    });

  }

  // UNIQUE CONSTRAINT ERROR

  if (error instanceof UniqueConstraintError) {

    return res.status(409).json({

      success: false,

      message: "Duplicate inventory entry number",

    });

  }

  // SEQUELIZE VALIDATION ERROR

  if (error instanceof ValidationError) {

    return res.status(400).json({

      success: false,

      message: "Validation failed",

      errors: error.errors.map((item) => ({

        field: item.path,

        message: item.message,

      })),

    });

  }

  // INTERNAL SERVER ERROR

  return res.status(500).json({

    success: false,

    message: defaultMessage,

  });

};

// =====================================================
// 1. CREATE INVENTORY IN
// POST /api/inventory-in
// =====================================================

exports.createInventoryIn = async (req, res) => {

  try {

    // ===============================================
    // AUTHENTICATED USER CONTEXT
    // ===============================================

    const context = getUserContext(req);

    if (!context) {

      return res.status(401).json({

        success: false,

        message: "Invalid authenticated user context",

      });

    }

    // ===============================================
    // PREPARE REQUEST DATA
    // ===============================================

    const body = req.body || {};

    const data = getAllowedFields(body);

    // ===============================================
    // DEFAULT INVENTORY IN DATE
    // ===============================================

    if (data.inDate === undefined) {

      data.inDate = getCurrentDate();

    }

    // ===============================================
    // VALIDATE PRODUCT INFORMATION
    // ===============================================

    validateInventoryInData(data);

    // ===============================================
    // NORMALIZE PRODUCT CODE AND UOM
    // ===============================================

    data.productCode =
      data.productCode.toUpperCase();

    data.uom =
      data.uom.toUpperCase();

    // ===============================================
    // GENERATE INVENTORY IN NUMBER
    // ===============================================

    const inventoryInNumber =
      generateInventoryInNumber();

    // ===============================================
    // CREATE INVENTORY IN RECORD
    // ===============================================

    const inventoryIn =
      await InventoryIn.create({

        ...data,

        inventoryInNumber,

        companyId: context.companyId,

        branchId: context.branchId,

        createdBy: context.userId,

      });

    // ===============================================
    // SUCCESS RESPONSE
    // ===============================================

    return res.status(201).json({

      success: true,

      message: "Inventory IN created successfully",

      data: formatInventoryIn(inventoryIn),

    });

  } catch (error) {

    return handleError(

      res,

      error,

      "Failed to create Inventory IN"

    );

  }

};

// =====================================================
// 2. GET ALL INVENTORY IN RECORDS
// GET /api/inventory-in
// =====================================================

exports.getAllInventoryIn = async (req, res) => {

  try {

    // ===============================================
    // AUTHENTICATED USER CONTEXT
    // ===============================================

    const context = getUserContext(req);

    if (!context) {

      return res.status(401).json({

        success: false,

        message: "Invalid authenticated user context",

      });

    }

    // ===============================================
    // PAGINATION
    // ===============================================

    const page = Number(
      req.query.page || 1
    );

    const limit = Number(
      req.query.limit || 10
    );

    if (

      !Number.isSafeInteger(page) ||

      page < 1 ||

      !Number.isSafeInteger(limit) ||

      limit < 1 ||

      limit > 100 ||

      !Number.isSafeInteger(
        (page - 1) * limit
      )

    ) {

      return res.status(400).json({

        success: false,

        message: "Invalid pagination parameters",

      });

    }

    const offset = (page - 1) * limit;

    // ===============================================
    // COMPANY AND BRANCH ISOLATION
    // ===============================================

    const where = getScope(context);

    // ===============================================
    // CATEGORY, SUBCATEGORY AND BRAND FILTER
    // ===============================================

    const filterFields = [

      "category",

      "subCategory",

      "brand",

      "productCode",

      "uom",

    ];

    filterFields.forEach((field) => {

      if (req.query[field] === undefined) {
        return;
      }

      if (
        typeof req.query[field] !== "string"
      ) {

        throw validationError(
          `Invalid ${field} filter`
        );

      }

      let value = req.query[field].trim();

      if (
        field === "productCode" ||
        field === "uom"
      ) {

        value = value.toUpperCase();

      }

      if (value) {

        where[field] = value;

      }

    });

    // ===============================================
    // PRODUCT SEARCH
    // ===============================================

    if (req.query.search !== undefined) {

      if (
        typeof req.query.search !== "string"
      ) {

        throw validationError(
          "Invalid search parameter"
        );

      }

      const search =
        req.query.search.trim();

      if (search.length > 150) {

        throw validationError(
          "Search cannot exceed 150 characters"
        );

      }

      if (search) {

        where[Op.or] = [

          {
            productName: {
              [Op.iLike]: `%${search}%`,
            },
          },

          {
            productCode: {
              [Op.iLike]: `%${search}%`,
            },
          },

          {
            inventoryInNumber: {
              [Op.iLike]: `%${search}%`,
            },
          },

          {
            brand: {
              [Op.iLike]: `%${search}%`,
            },
          },

          {
            category: {
              [Op.iLike]: `%${search}%`,
            },
          },

        ];

      }

    }

    // ===============================================
    // DATE RANGE FILTER
    // ===============================================

    const {
      startDate,
      endDate,
    } = req.query;

    if (startDate !== undefined) {

      if (!isValidDate(startDate)) {

        throw validationError(
          "Invalid start date"
        );

      }

    }

    if (endDate !== undefined) {

      if (!isValidDate(endDate)) {

        throw validationError(
          "Invalid end date"
        );

      }

    }

    if (
      startDate &&
      endDate &&
      startDate > endDate
    ) {

      throw validationError(
        "Start date cannot be after end date"
      );

    }

    if (startDate || endDate) {

      where.inDate = {};

      if (startDate) {

        where.inDate[Op.gte] = startDate;

      }

      if (endDate) {

        where.inDate[Op.lte] = endDate;

      }

    }

    // ===============================================
    // FETCH INVENTORY IN RECORDS
    // ===============================================

    const { count, rows } =
      await InventoryIn.findAndCountAll({

        where,

        limit,

        offset,

        order: [

          [
            sequelize.col("created_at"),
            "DESC",
          ],

          ["id", "DESC"],

        ],

      });

    // ===============================================
    // SUCCESS RESPONSE
    // ===============================================

    return res.status(200).json({

      success: true,

      message: "Inventory IN records fetched successfully",

      data: rows.map(formatInventoryIn),

      pagination: {

        totalRecords: count,

        currentPage: page,

        limit,

        totalPages: Math.ceil(
          count / limit
        ),

      },

    });

  } catch (error) {

    return handleError(

      res,

      error,

      "Failed to fetch Inventory IN records"

    );

  }

};

// =====================================================
// 3. GET SINGLE INVENTORY IN RECORD
// GET /api/inventory-in/:id
// =====================================================

exports.getInventoryInById = async (req, res) => {

  try {

    // ===============================================
    // AUTHENTICATED USER CONTEXT
    // ===============================================

    const context = getUserContext(req);

    if (!context) {

      return res.status(401).json({

        success: false,

        message: "Invalid authenticated user context",

      });

    }

    // ===============================================
    // VALIDATE RECORD ID
    // ===============================================

    const { id } = req.params;

    if (!isValidUUID(id)) {

      return res.status(400).json({

        success: false,

        message: "Invalid Inventory IN ID",

      });

    }

    // ===============================================
    // FETCH INVENTORY IN RECORD
    // ===============================================

    const inventoryIn =
      await InventoryIn.findOne({

        where: {

          id,

          ...getScope(context),

        },

      });

    // ===============================================
    // CHECK RECORD EXISTS
    // ===============================================

    if (!inventoryIn) {

      return res.status(404).json({

        success: false,

        message: "Inventory IN record not found",

      });

    }

    // ===============================================
    // SUCCESS RESPONSE
    // ===============================================

    return res.status(200).json({

      success: true,

      message: "Inventory IN fetched successfully",

      data: formatInventoryIn(inventoryIn),

    });

  } catch (error) {

    return handleError(

      res,

      error,

      "Failed to fetch Inventory IN"

    );

  }

};

// =====================================================
// 4. GET INVENTORY IN SUMMARY
// GET /api/inventory-in/summary
// =====================================================

exports.getInventoryInSummary = async (req, res) => {

  try {

    // ===============================================
    // AUTHENTICATED USER CONTEXT
    // ===============================================

    const context = getUserContext(req);

    if (!context) {

      return res.status(401).json({

        success: false,

        message: "Invalid authenticated user context",

      });

    }

    const where = getScope(context);

    const today = getCurrentDate();

    // ===============================================
    // FETCH SUMMARY DATA
    // ===============================================

    const [

      totalEntries,

      todayEntries,

      totalProducts,

      totalCategories,

      quantityByUom,

    ] = await Promise.all([

      // TOTAL INVENTORY IN ENTRIES

      InventoryIn.count({

        where,

      }),

      // TODAY INVENTORY IN ENTRIES

      InventoryIn.count({

        where: {

          ...where,

          inDate: today,

        },

      }),

      // UNIQUE PRODUCTS

      InventoryIn.count({

        where,

        distinct: true,

        col: "product_code",

      }),

      // UNIQUE CATEGORIES

      InventoryIn.count({

        where,

        distinct: true,

        col: "category",

      }),

      // RECEIVED QUANTITY GROUPED BY UOM

      InventoryIn.findAll({

        attributes: [

          "uom",

          [

            sequelize.fn(

              "SUM",

              sequelize.col("quantity")

            ),

            "totalQuantity",

          ],

        ],

        where,

        group: ["uom"],

        order: [["uom", "ASC"]],

        raw: true,

      }),

    ]);

    // ===============================================
    // SUCCESS RESPONSE
    // ===============================================

    return res.status(200).json({

      success: true,

      message: "Inventory IN summary fetched successfully",

      data: {

        totalEntries,

        todayEntries,

        totalProducts,

        totalCategories,

        quantityByUom,

      },

    });

  } catch (error) {

    return handleError(

      res,

      error,

      "Failed to fetch Inventory IN summary"

    );

  }

};

// =====================================================
// 5. GET PRODUCT RECEIVING SUMMARY
// GET /api/inventory-in/products
// =====================================================

exports.getInventoryInProducts = async (req, res) => {

  try {

    // ===============================================
    // AUTHENTICATED USER CONTEXT
    // ===============================================

    const context = getUserContext(req);

    if (!context) {

      return res.status(401).json({

        success: false,

        message: "Invalid authenticated user context",

      });

    }

    const where = getScope(context);

    // ===============================================
    // OPTIONAL PRODUCT CODE FILTER
    // ===============================================

    if (req.query.productCode !== undefined) {

      if (
        typeof req.query.productCode !== "string"
      ) {

        throw validationError(
          "Invalid product code"
        );

      }

      where.productCode =
        req.query.productCode
          .trim()
          .toUpperCase();

    }

    // ===============================================
    // GROUP RECEIVED QUANTITY BY PRODUCT AND UOM
    // ===============================================

    const products =
      await InventoryIn.findAll({

        attributes: [

          "productCode",

          "uom",

          [

            sequelize.fn(

              "SUM",

              sequelize.col("quantity")

            ),

            "totalReceivedQuantity",

          ],

          [

            sequelize.fn(

              "COUNT",

              sequelize.col("id")

            ),

            "totalReceivingEntries",

          ],

        ],

        where,

        group: [

          sequelize.col("product_code"),

          sequelize.col("uom"),

        ],

        order: [

          [
            sequelize.col("product_code"),
            "ASC",
          ],

          ["uom", "ASC"],

        ],

        raw: true,

      });

    // ===============================================
    // SUCCESS RESPONSE
    // ===============================================

    return res.status(200).json({

      success: true,

      message: "Product receiving summary fetched successfully",

      data: products,

    });

  } catch (error) {

    return handleError(

      res,

      error,

      "Failed to fetch product receiving summary"

    );

  }

};