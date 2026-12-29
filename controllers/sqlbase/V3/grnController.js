const {
  RFQ,
  GRN,
  InventoryIn,
  sequelize,
} = require("../../../model/SQL_Model");

const {
  ValidationError,
  UniqueConstraintError,
} = require("sequelize");

const { randomUUID, createHash } = require("crypto");

const Decimal = require("decimal.js");

const { calculateItemPricing, calculateGRNTotals, getPostingPricing } = require("../../../utils/calculateGRNPricing");

const {
  getGRNReservations,
} = require("../../../utils/grnReservations");

const generateGRNNumber = require(
  "../../../utils/generateGRNNumber"
);

const generateInventoryInNumber = require(
  "../../../utils/generateInventoryInNumber"
);

// =====================================================
// ERROR HELPERS
// =====================================================

const apiError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const handleError = (res, error, message) => {
  const seen = new Set();

  const printErrorDetails = (err) => {
    if (
      !err ||
      typeof err !== "object" ||
      seen.has(err)
    ) {
      return;
    }

    seen.add(err);

    console.error({
      name: err.name,
      message: err.message,
      field: err.path,
      validator: err.validatorKey,
      code: err.code,
    });

    if (Array.isArray(err.errors)) {
      err.errors.forEach(printErrorDetails);
    } else if (err.errors) {
      printErrorDetails(err.errors);
    }

    if (err.original) {
      printErrorDetails(err.original);
    }

    if (err.parent) {
      printErrorDetails(err.parent);
    }

    if (err.cause) {
      printErrorDetails(err.cause);
    }
  };

  console.error("================================");
  console.error("Operation:", message);
  printErrorDetails(error);
  console.error("================================");

  if (
    [400, 401, 403, 404, 409].includes(
      error.statusCode
    )
  ) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  if (error instanceof UniqueConstraintError) {
    return res.status(409).json({
      success: false,
      message: "Duplicate GRN or invoice entry",
    });
  }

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

  return res.status(500).json({
    success: false,
    message,
  });
};

// =====================================================
// USER CONTEXT
// =====================================================

const getContext = (req) => {
  const user = req.user;

  if (!user) {
    throw apiError(401, "Unauthorized access");
  }

  if (
    user.role === "super_admin" &&
    user.is_active !== false
  ) {
    return {
      role: "super_admin",

      userId: String(
        user.id ?? user.email ?? "super_admin"
      ),
    };
  }

  if (
    user.role !== "employee" ||
    !user.is_active ||
    !user.company_id ||
    !user.branch_id ||
    user.id === undefined ||
    user.id === null
  ) {
    throw apiError(
      403,
      "Invalid employee access"
    );
  }

  return {
    role: "employee",
    userId: String(user.id),
    companyId: String(user.company_id),
    branchId: String(user.branch_id),
    permissions: user.permissions || {},
  };
};

// =====================================================
// COMPANY AND BRANCH SCOPE
// =====================================================

const getScope = (context) => {
  if (context.role === "super_admin") {
    return {};
  }

  return {
    companyId: context.companyId,
    branchId: context.branchId,
  };
};

// =====================================================
// SUPER ADMIN VALIDATION
// =====================================================

const requireSuperAdmin = (req) => {
  const context = getContext(req);

  if (context.role !== "super_admin") {
    throw apiError(
      403,
      "Super Admin access required"
    );
  }

  return context;
};

// =====================================================
// UUID VALIDATION
// =====================================================

const validateUUID = (value, field) => {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw apiError(
      400,
      `Invalid ${field}`
    );
  }
};

// =====================================================
// TEXT VALIDATION
// =====================================================

const readText = (
  value,
  field,
  maxLength = 255,
  required = false
) => {
  if (
    value === undefined ||
    value === null
  ) {
    if (required) {
      throw apiError(
        400,
        `${field} is required`
      );
    }

    return null;
  }

  if (typeof value !== "string") {
    throw apiError(
      400,
      `${field} must be a string`
    );
  }

  const text = value.trim();

  if (required && !text) {
    throw apiError(
      400,
      `${field} is required`
    );
  }

  if (text.length > maxLength) {
    throw apiError(
      400,
      `${field} exceeds maximum length`
    );
  }

  return text || null;
};

// =====================================================
// CURRENT INDIAN DATE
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

  const result = {};

  parts.forEach((part) => {
    result[part.type] = part.value;
  });

  return `${result.year}-${result.month}-${result.day}`;
};

// =====================================================
// DATE VALIDATION
// =====================================================

const validateDate = (value, field) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw apiError(
      400,
      `Invalid ${field}`
    );
  }

  const date = new Date(
    `${value}T00:00:00.000Z`
  );

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw apiError(
      400,
      `Invalid ${field}`
    );
  }
};

// =====================================================
// QUANTITY VALIDATION
// =====================================================

const readQuantity = (value) => {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    throw apiError(
      400,
      "Invalid receiving quantity"
    );
  }

  const text = String(value).trim();

  if (!/^\d{1,13}(\.\d{1,3})?$/.test(text)) {
    throw apiError(
      400,
      "Quantity must have maximum 3 decimal places"
    );
  }

  const quantity = new Decimal(text);

  if (
    quantity.lte(0) ||
    quantity.mul(1000).gt(
      Number.MAX_SAFE_INTEGER
    )
  ) {
    throw apiError(
      400,
      "Invalid receiving quantity"
    );
  }

  return quantity;
};

// =====================================================
// MULTIPART REQUEST PARSER
// =====================================================

const parseRequest = (req) => {
  if (typeof req.body?.data !== "string") {
    throw apiError(
      400,
      "GRN data is required"
    );
  }

  let data;

  try {
    data = JSON.parse(req.body.data);
  } catch {
    throw apiError(
      400,
      "GRN data must be valid JSON"
    );
  }

  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    throw apiError(
      400,
      "Invalid GRN data"
    );
  }

  return data;
};

// =====================================================
// PREPARE EDITABLE RFQ DETAILS
// =====================================================

const prepareRFQDetails = (data, rfq) => {
  const fields = {
    companyName: 255,
    referenceNumber: 100,
    department: 150,
    supplierName: 255,
    supplierGstin: 15,
    billingAddress: 10000,
    deliveryAddress: 10000,
    paymentTerms: 255,
    remarks: 10000,
  };

  const details = {};

  for (
    const [field, maxLength]
    of Object.entries(fields)
  ) {
    const value =
      data[field] !== undefined
        ? data[field]
        : rfq[field];

    details[field] = readText(
      value,
      field,
      maxLength,
      [
        "companyName",
        "deliveryAddress",
      ].includes(field)
    );
  }

  details.rfqDate =
    data.rfqDate ?? rfq.rfqDate;

  details.requiredBy =
    data.requiredBy ?? rfq.requiredBy;

  validateDate(
    details.rfqDate,
    "RFQ date"
  );

  validateDate(
    details.requiredBy,
    "required by date"
  );

  if (details.requiredBy < details.rfqDate) {
    throw apiError(
      400,
      "Required by date cannot be before RFQ date"
    );
  }

  if (details.supplierGstin) {
    details.supplierGstin =
      details.supplierGstin.toUpperCase();

    if (
      !/^[0-9A-Z]{15}$/.test(
        details.supplierGstin
      )
    ) {
      throw apiError(
        400,
        "Invalid supplier GSTIN"
      );
    }
  }

  return details;
};

// =====================================================
// PREPARE GRN MATERIALS
// =====================================================

const prepareReceivingItems = (
  submittedItems,
  rfqItems,
  reservations = new Map()
) => {
  if (
    !Array.isArray(submittedItems) ||
    !submittedItems.length
  ) {
    throw apiError(
      400,
      "At least one receiving item is required"
    );
  }

  if (
    !Array.isArray(rfqItems) ||
    !rfqItems.length
  ) {
    throw apiError(
      409,
      "RFQ does not contain valid items"
    );
  }

  const rfqItemMap = new Map(
    rfqItems.map((item) => [
      item.itemId,
      item,
    ])
  );

  const usedItemIds = new Set();

  const extraFields = {
    subCategory: 150,
    materialGrade: 150,
    color: 100,
    insulationSheath: 150,
    type: 150,
    conductor: 150,
    corePair: 100,
    size: 100,
    voltageGrade: 100,
    standardIS: 150,
    typicalPackingLength: 150,
    usage: 150,
    typicalApplication: 10000,
  };

  return submittedItems.map((input, index) => {
    const row = index + 1;

    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input)
    ) {
      throw apiError(
        400,
        `Invalid item at row ${row}`
      );
    }

    const rfqItemId = readText(
      input.rfqItemId,
      "RFQ item ID",
      100,
      true
    );

    const original =
      rfqItemMap.get(rfqItemId);

    if (!original) {
      throw apiError(
        400,
        `Invalid RFQ item at row ${row}`
      );
    }

    if (usedItemIds.has(rfqItemId)) {
      throw apiError(
        400,
        `Duplicate RFQ item at row ${row}`
      );
    }

    usedItemIds.add(rfqItemId);

    // PRODUCT CODE

    const itemCode = readText(
      input.itemCode ?? original.itemCode,
      "Item code",
      150,
      true
    ).toUpperCase();

    if (
      itemCode !==
      String(original.itemCode)
        .trim()
        .toUpperCase()
    ) {
      throw apiError(
        400,
        `Approved item code cannot be changed at row ${row}`
      );
    }

    // UNIT OF MEASUREMENT

    const uom = readText(
      input.uom ?? original.uom,
      "UOM",
      50,
      true
    ).toUpperCase();

    if (
      uom !==
      String(original.uom)
        .trim()
        .toUpperCase()
    ) {
      throw apiError(
        400,
        `Approved UOM cannot be changed at row ${row}`
      );
    }

    // QUANTITY VALIDATION

    const quantity =
      readQuantity(input.quantity);

    const requiredQuantity =
      new Decimal(original.quantity);

    const previouslyReceived =
      new Decimal(
        original.receivedQuantity || 0
      );

    if (
      !requiredQuantity.isFinite() ||
      !previouslyReceived.isFinite() ||
      requiredQuantity.lte(0) ||
      previouslyReceived.lt(0)
    ) {
      throw apiError(
        409,
        "Invalid RFQ quantities"
      );
    }

    const pendingQuantity =
      requiredQuantity.minus(
        previouslyReceived
      );

    const reservedQuantity =
      reservations.get(rfqItemId) ||
      new Decimal(0);

    const availableQuantity =
      pendingQuantity.minus(
        reservedQuantity
      );

    if (quantity.gt(availableQuantity)) {
      throw apiError(
        409,
        `Receiving quantity exceeds available quantity for ${itemCode}`
      );
    }

    // MATERIAL DESCRIPTION

    const materialDescription = readText(
      input.materialDescription ??
        original.materialDescription,
      "Material description",
      10000,
      true
    );

    const category = readText(
      input.category,
      "Category",
      150,
      true
    );

    const productName = readText(
      input.productName ??
        materialDescription,
      "Product name",
      255,
      true
    );

    const brand = readText(
      input.brand ?? original.brand,
      "Brand",
      150
    );

    const family = readText(
      input.family ?? original.family,
      "Family",
      150
    );

    const hsnCode = readText(
      input.hsnCode ?? original.hsnCode,
      "HSN code",
      8
    );

    if (
      hsnCode &&
      !/^[0-9]{4,8}$/.test(hsnCode)
    ) {
      throw apiError(
        400,
        `Invalid HSN code at row ${row}`
      );
    }

    // ADDITIONAL MATERIAL DETAILS

    const additional = {};

    for (
      const [field, maxLength]
      of Object.entries(extraFields)
    ) {
      additional[field] = readText(
        input[field],
        field,
        maxLength
      );
    }

    const pricing = calculateItemPricing(quantity.toFixed(3), input.unitPrice, input.gstPercent, row);

    return {
      ...pricing,
      rfqItemId,
      itemCode,
      brand,
      family,
      hsnCode,
      materialDescription,

      requiredQuantity:
        requiredQuantity.toFixed(3),

      previouslyReceivedQuantity:
        previouslyReceived.toFixed(3),

      quantity: quantity.toFixed(3),

      remainingQuantity:
        pendingQuantity
          .minus(quantity)
          .toFixed(3),

      reservedQuantityAtSubmission:
        reservedQuantity.toFixed(3),

      uom,
      category,
      productName,

      ...additional,

      inventoryInId: randomUUID(),

      inventoryInNumber:
        generateInventoryInNumber(),
    };
  });
};

// =====================================================
// FORMAT GRN RESPONSE
// =====================================================

const formatGRN = (record) => {
  const data = record.toJSON();

  delete data.invoiceData;
  delete data.requestHash;

  data.invoiceFile = {
    fileName: data.invoiceFileName,
    mimeType: data.invoiceMimeType,
    size: data.invoiceSize,

    url: `/api/grn/${data.id}/invoice`,
  };

  data.inventoryPosted =
    Boolean(data.inventoryPostedAt);

  data.pricingStatus = data.grandTotal == null ? "legacy_unpriced" : "priced";

  return data;
};

// =====================================================
// 1. CREATE GRN
// POST /api/grn
// =====================================================

exports.createGRN = async (req, res) => {
  try {
    const context = getContext(req);

    // SALES OR PURCHASE PERMISSION

    if (
      context.role !== "employee" ||
      !(
        context.permissions.sales === true ||
        context.permissions.purchase === true
      )
    ) {
      throw apiError(
        403,
        "Sales or purchase permission required"
      );
    }

    const body = parseRequest(req);

    validateUUID(
      body.rfqId,
      "RFQ ID"
    );

    validateUUID(
      body.requestId,
      "request ID"
    );

    // INVOICE DETAILS

    const invoiceNumber = readText(
      body.invoiceNumber,
      "Invoice number",
      150,
      true
    ).toUpperCase();

    if (!req.file?.buffer) {
      throw apiError(
        400,
        "Invoice upload is required"
      );
    }

    // RECEIVING DATE

    const receivingDate =
      body.receivingDate ??
      getCurrentDate();

    validateDate(
      receivingDate,
      "receiving date"
    );

    if (
      receivingDate > getCurrentDate()
    ) {
      throw apiError(
        400,
        "Receiving date cannot be in the future"
      );
    }

    // DUPLICATE REQUEST HASH

    const requestHash = createHash("sha256")
      .update(req.body.data, "utf8")
      .update("\0")
      .update(req.file.buffer)
      .digest("hex");

    // START TRANSACTION

    const result =
      await sequelize.transaction(
        async (transaction) => {
          // LOCK RFQ

          const rfq = await RFQ.findOne({
            where: {
              id: body.rfqId,
              ...getScope(context),
            },

            transaction,

            lock: transaction.LOCK.UPDATE,
          });

          if (!rfq) {
            throw apiError(
              404,
              "RFQ not found"
            );
          }

          // DUPLICATE REQUEST CHECK

          const existingRequest =
            await GRN.unscoped().findOne({
              attributes: {
                exclude: ["invoiceData"],
              },

              where: {
                ...getScope(context),

                requestId:
                  body.requestId,
              },

              transaction,
            });

          if (existingRequest) {
            if (
              existingRequest.requestHash !==
              requestHash
            ) {
              throw apiError(
                409,
                "Request ID is already used with different data"
              );
            }

            return {
              alreadyCreated: true,

              grn: existingRequest,

              rfqStatus: rfq.status,
            };
          }

          // RFQ APPROVAL CHECK

          if (
            rfq.approvalStatus !== "approved"
          ) {
            throw apiError(
              409,
              "RFQ must be approved by Super Admin"
            );
          }

          if (rfq.status === "completed") {
            throw apiError(
              409,
              "RFQ is already fully received"
            );
          }

          // DUPLICATE INVOICE CHECK

          const existingInvoice =
            await GRN.findOne({
              where: {
                rfqId: rfq.id,
                invoiceNumber,
              },

              transaction,
            });

          if (existingInvoice) {
            throw apiError(
              409,
              "A GRN already exists for this RFQ invoice"
            );
          }

          const rfqDetails =
            prepareRFQDetails(
              body,
              rfq
            );

          // RESERVED MATERIAL QUANTITY

          const reservations =
            await getGRNReservations(
              GRN,
              [rfq.id],
              transaction
            );

          const items =
            prepareReceivingItems(
              body.items,
              rfq.items,
              reservations.get(rfq.id)
            );

          const pricingTotals = calculateGRNTotals(items);

          const grnNumber =
            generateGRNNumber();

          const invoiceFileName =
            String(
              req.file.originalname ||
                "invoice"
            )
              .replace(
                /[\x00-\x1F\x7F]/g,
                ""
              )
              .split(/[/\\]/)
              .pop()
              .slice(0, 255) ||
            "invoice";

          // CREATE PENDING GRN

          const grn = await GRN.create(
            {
              grnNumber,

              rfqId: rfq.id,

              rfqNumber: rfq.rfqNumber,

              companyId: context.companyId,

              branchId: context.branchId,

              rfqDetails,

              invoiceNumber,

              invoiceFileName,

              invoiceMimeType:
                req.file.mimetype,

              invoiceSize:
                req.file.size,

              invoiceData:
                req.file.buffer,

              receivingDate,

              items,

              ...pricingTotals,

              requestId:
                body.requestId,

              requestHash,

              createdBy:
                context.userId,

              approvalStatus: "pending",

              inventoryPostedAt: null,
            },
            { transaction }
          );

          // INVENTORY WILL NOT POST YET

          return {
            alreadyCreated: false,

            grn,

            rfqStatus: rfq.status,

            inventoryEntriesCreated: 0,
          };
        }
      );

    return res
      .status(
        result.alreadyCreated ? 200 : 201
      )
      .json({
        success: true,

        message: result.alreadyCreated
          ? "GRN already created successfully"
          : "GRN submitted for Super Admin approval",

        data: formatGRN(result.grn),

        rfqStatus: result.rfqStatus,

        inventoryEntriesCreated:
          result.inventoryEntriesCreated ?? 0,
      });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to create GRN"
    );
  }
};

// =====================================================
// COMMON GRN LIST FUNCTION
// =====================================================

const listGRNs = async (
  req,
  res,
  pendingOnly = false
) => {
  try {
    const context = getContext(req);

    if (
      pendingOnly &&
      context.role !== "super_admin"
    ) {
      throw apiError(
        403,
        "Super Admin access required"
      );
    }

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
      throw apiError(
        400,
        "Invalid pagination parameters"
      );
    }

    const where = getScope(context);

    if (pendingOnly) {
      where.approvalStatus = "pending";
    } else if (
      req.query.approvalStatus !== undefined
    ) {
      if (
        ![
          "pending",
          "approved",
          "rejected",
        ].includes(
          req.query.approvalStatus
        )
      ) {
        throw apiError(
          400,
          "Invalid GRN approval status"
        );
      }

      where.approvalStatus =
        req.query.approvalStatus;
    }

    if (req.query.rfqId !== undefined) {
      validateUUID(
        req.query.rfqId,
        "RFQ ID"
      );

      where.rfqId = req.query.rfqId;
    }

    const { count, rows } =
      await GRN.findAndCountAll({
        where,

        limit,

        offset: (page - 1) * limit,

        order: [
          [
            sequelize.col("created_at"),
            "DESC",
          ],
          ["id", "DESC"],
        ],
      });

    return res.status(200).json({
      success: true,

      message:
        "GRNs fetched successfully",

      data: rows.map(formatGRN),

      pagination: {
        totalRecords: count,

        currentPage: page,

        limit,

        totalPages:
          Math.ceil(count / limit),
      },
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to fetch GRNs"
    );
  }
};

// =====================================================
// 2. GET ALL GRNs
// GET /api/grn
// =====================================================

exports.getAllGRNs = (req, res) =>
  listGRNs(req, res);

// =====================================================
// 3. GET PENDING GRNs — SUPER ADMIN
// GET /api/grn/admin/pending
// =====================================================

exports.getPendingGRNs = (req, res) =>
  listGRNs(req, res, true);

// =====================================================
// 4. GET SINGLE GRN
// GET /api/grn/:id
// =====================================================

exports.getGRNById = async (req, res) => {
  try {
    const context = getContext(req);

    const { id } = req.params;

    validateUUID(
      id,
      "GRN ID"
    );

    const grn = await GRN.findOne({
      where: {
        id,
        ...getScope(context),
      },
    });

    if (!grn) {
      throw apiError(
        404,
        "GRN not found"
      );
    }

    return res.status(200).json({
      success: true,

      message:
        "GRN fetched successfully",

      data: formatGRN(grn),
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to fetch GRN"
    );
  }
};

// =====================================================
// 5. DOWNLOAD INVOICE
// GET /api/grn/:id/invoice
// =====================================================

exports.downloadInvoice = async (
  req,
  res
) => {
  try {
    const context = getContext(req);

    const { id } = req.params;

    validateUUID(
      id,
      "GRN ID"
    );

    const grn =
      await GRN.unscoped().findOne({
        attributes: [
          "grnNumber",
          "invoiceData",
          "invoiceMimeType",
        ],

        where: {
          id,
          ...getScope(context),
        },
      });

    if (!grn || !grn.invoiceData) {
      throw apiError(
        404,
        "Invoice not found"
      );
    }

    const extensions = {
      "application/pdf": "pdf",
      "image/jpeg": "jpg",
      "image/png": "png",
    };

    const extension =
      extensions[grn.invoiceMimeType];

    if (!extension) {
      throw apiError(
        400,
        "Unsupported invoice file type"
      );
    }

    res.attachment(
      `${grn.grnNumber}.${extension}`
    );

    res.setHeader(
      "Content-Type",
      grn.invoiceMimeType
    );

    res.setHeader(
      "X-Content-Type-Options",
      "nosniff"
    );

    res.setHeader(
      "Cache-Control",
      "private, no-store"
    );

    return res.send(
      Buffer.from(grn.invoiceData)
    );
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to download invoice"
    );
  }
};

// =====================================================
// LOCK GRN AND RFQ FOR APPROVAL
// =====================================================

const lockPendingGRN = async (
  id,
  transaction
) => {
  const initial =
    await GRN.findByPk(id, {
      attributes: [
        "id",
        "rfqId",
      ],

      transaction,
    });

  if (!initial) {
    throw apiError(
      404,
      "GRN not found"
    );
  }

  // ALWAYS LOCK RFQ FIRST

  const rfq = await RFQ.findByPk(
    initial.rfqId,
    {
      transaction,

      lock: transaction.LOCK.UPDATE,
    }
  );

  if (!rfq) {
    throw apiError(
      409,
      "Linked RFQ not found"
    );
  }

  // THEN LOCK GRN

  const grn = await GRN.findByPk(
    id,
    {
      transaction,

      lock: transaction.LOCK.UPDATE,
    }
  );

  if (
    !grn ||
    grn.rfqId !== rfq.id
  ) {
    throw apiError(
      409,
      "Linked GRN changed"
    );
  }

  if (
    grn.approvalStatus !== "pending" ||
    grn.inventoryPostedAt
  ) {
    throw apiError(
      409,
      "GRN has already been reviewed or posted"
    );
  }

  if (
    String(grn.companyId) !==
      String(rfq.companyId) ||

    String(grn.branchId) !==
      String(rfq.branchId)
  ) {
    throw apiError(
      409,
      "GRN and RFQ company or branch mismatch"
    );
  }

  // CHECK EXISTING INVENTORY

  const existing =
    await InventoryIn.findOne({
      attributes: ["id"],

      where: {
        grnId: grn.id,
      },

      transaction,
    });

  if (existing) {
    throw apiError(
      409,
      "Inventory already exists for this GRN"
    );
  }

  return {
    grn,
    rfq,
  };
};

// =====================================================
// PREPARE INVENTORY POSTING
// =====================================================

const preparePosting = (
  grn,
  rfq
) => {
  if (
    rfq.approvalStatus !== "approved" ||
    rfq.status === "completed"
  ) {
    throw apiError(
      409,
      "Linked RFQ is no longer eligible for receiving"
    );
  }

  if (
    !Array.isArray(grn.items) ||
    !grn.items.length ||
    !Array.isArray(rfq.items) ||
    !rfq.items.length
  ) {
    throw apiError(
      409,
      "Invalid GRN or RFQ materials"
    );
  }

  const originalItems = new Map(
    rfq.items.map((item) => [
      item.itemId,
      item,
    ])
  );

  const receivingMap = new Map();

  const items = grn.items;

  for (const item of items) {
    const original =
      originalItems.get(item.rfqItemId);

    if (
      !original ||
      receivingMap.has(item.rfqItemId)
    ) {
      throw apiError(
        409,
        "Invalid or duplicate RFQ item in GRN"
      );
    }

    if (
      String(original.itemCode)
        .trim()
        .toUpperCase() !== item.itemCode ||

      String(original.uom)
        .trim()
        .toUpperCase() !== item.uom
    ) {
      throw apiError(
        409,
        "Approved item code or UOM does not match"
      );
    }

    const quantity =
      readQuantity(item.quantity);

    const required =
      new Decimal(original.quantity);

    const received =
      new Decimal(
        original.receivedQuantity || 0
      );

    if (
      !required.isFinite() ||
      !received.isFinite() ||
      required.lte(0) ||
      received.lt(0) ||

      quantity.gt(
        required.minus(received)
      )
    ) {
      throw apiError(
        409,
        `Receiving quantity exceeds pending quantity for ${item.itemCode}`
      );
    }

    validateUUID(
      item.inventoryInId,
      "inventory entry ID"
    );

    readText(
      item.inventoryInNumber,
      "Inventory entry number",
      100,
      true
    );

    receivingMap.set(
      item.rfqItemId,
      quantity
    );
  }

  // PREPARE INVENTORY IN RECORDS

  const postingPrices = getPostingPricing(grn);

  const inventoryRecords = items.map(
    (item, index) => ({
      ...postingPrices[index],
      id: item.inventoryInId,

      inventoryInNumber:
        item.inventoryInNumber,

      rfqId: rfq.id,

      grnId: grn.id,

      rfqItemId:
        item.rfqItemId,

      inDate:
        grn.receivingDate,

      category:
        item.category,

      subCategory:
        item.subCategory,

      productName:
        item.productName,

      productCode:
        item.itemCode,

      brand:
        item.brand,

      hsnCode:
        item.hsnCode,

      materialGrade:
        item.materialGrade,

      color:
        item.color,

      insulationSheath:
        item.insulationSheath,

      type:
        item.type,

      conductor:
        item.conductor,

      corePair:
        item.corePair,

      size:
        item.size,

      voltageGrade:
        item.voltageGrade,

      standardIS:
        item.standardIS,

      typicalPackingLength:
        item.typicalPackingLength,

      usage:
        item.usage,

      typicalApplication:
        item.typicalApplication,

      itemDescription:
        item.materialDescription,

      quantity:
        item.quantity,

      uom:
        item.uom,

      companyId:
        grn.companyId,

      branchId:
        grn.branchId,

      createdBy:
        grn.createdBy,
    })
  );

  // UPDATE RFQ RECEIVED QUANTITY

  const updatedRFQItems =
    rfq.items.map((item) => ({
      ...item,

      receivedQuantity: new Decimal(
        item.receivedQuantity || 0
      )
        .plus(
          receivingMap.get(item.itemId) || 0
        )
        .toNumber(),
    }));

  // UPDATE RFQ RECEIVING STATUS

  const status = updatedRFQItems.every(
    (item) =>
      new Decimal(
        item.receivedQuantity
      ).eq(item.quantity)
  )
    ? "completed"
    : "partially_received";

  return {
    inventoryRecords,
    updatedRFQItems,
    status,
  };
};

// =====================================================
// 6. APPROVE GRN — SUPER ADMIN
// PATCH /api/grn/:id/approve
// UPDATED: CREATEDAT AND UPDATEDAT FIX
// =====================================================

exports.approveGRN = async (req, res) => {
  try {
    const context =
      requireSuperAdmin(req);

    const { id } = req.params;

    validateUUID(
      id,
      "GRN ID"
    );

    const result =
      await sequelize.transaction(
        async (transaction) => {
          const { grn, rfq } =
            await lockPendingGRN(
              id,
              transaction
            );

          const {
            inventoryRecords,
            updatedRFQItems,
            status,
          } = preparePosting(
            grn,
            rfq
          );

          // ==========================================
          // FIX: INVENTORY TIMESTAMPS BEFORE VALIDATION
          // ==========================================

          const now = new Date();

          const finalInventoryRecords =
            inventoryRecords.map((item) => ({
              ...item,

              createdAt: now,

              updatedAt: now,
            }));

          // ==========================================
          // ADD MATERIALS TO INVENTORY
          // ==========================================

          await InventoryIn.bulkCreate(
            finalInventoryRecords,
            {
              transaction,

              validate: true,
            }
          );

          // UPDATE RFQ

          await rfq.update(
            {
              items: updatedRFQItems,

              status,
            },
            {
              transaction,
            }
          );

          // APPROVE GRN

          await grn.update(
            {
              approvalStatus:
                "approved",

              approvedBy:
                context.userId,

              approvedAt:
                now,

              inventoryPostedAt:
                now,

              rejectedBy:
                null,

              rejectedAt:
                null,

              rejectionReason:
                null,
            },
            {
              transaction,
            }
          );

          return {
            grn,

            rfqStatus: status,

            inventoryEntriesCreated:
              finalInventoryRecords.length,
          };
        }
      );

    return res.status(200).json({
      success: true,

      message:
        "GRN approved and materials added to inventory successfully",

      data:
        formatGRN(result.grn),

      rfqStatus:
        result.rfqStatus,

      inventoryEntriesCreated:
        result.inventoryEntriesCreated,
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to approve GRN"
    );
  }
};

// =====================================================
// 7. REJECT GRN — SUPER ADMIN
// PATCH /api/grn/:id/reject
// =====================================================

exports.rejectGRN = async (req, res) => {
  try {
    const context =
      requireSuperAdmin(req);

    const { id } = req.params;

    validateUUID(
      id,
      "GRN ID"
    );

    const rejectionReason =
      readText(
        req.body?.rejectionReason,
        "Rejection reason",
        10000,
        true
      );

    const result =
      await sequelize.transaction(
        async (transaction) => {
          const { grn, rfq } =
            await lockPendingGRN(
              id,
              transaction
            );

          await grn.update(
            {
              approvalStatus:
                "rejected",

              rejectedBy:
                context.userId,

              rejectedAt:
                new Date(),

              rejectionReason,

              approvedBy:
                null,

              approvedAt:
                null,

              inventoryPostedAt:
                null,
            },
            {
              transaction,
            }
          );

          return {
            grn,

            rfqStatus: rfq.status,
          };
        }
      );

    return res.status(200).json({
      success: true,

      message:
        "GRN rejected successfully; no inventory was added",

      data:
        formatGRN(result.grn),

      rfqStatus:
        result.rfqStatus,

      inventoryEntriesCreated: 0,
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to reject GRN"
    );
  }
};