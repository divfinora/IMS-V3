
const {
  RFQ,
  GRN,
  sequelize,
} = require("../../../model/SQL_Model");

const {
  ValidationError,
  UniqueConstraintError,
} = require("sequelize");

const {
  getGRNReservations,
  getItemQuantities,
} = require("../../../utils/grnReservations");

const generateRFQNumber = require(
  "../../../utils/generateRFQNumber"
);

const prepareRFQItems = require(
  "../../../utils/prepareRFQItems"
);

// =====================================================
// ALLOWED RFQ FIELDS
// =====================================================

const allowedFields = [
  "rfqDate",
  "companyName",
  "referenceNumber",
  "department",
  "requiredBy",
  "supplierName",
  "supplierGstin",
  "billingAddress",
  "deliveryAddress",
  "paymentTerms",
  "remarks",
];

const approvalStatuses = [
  "pending",
  "approved",
  "rejected",
];

const receivingStatuses = [
  "pending",
  "partially_received",
  "completed",
];

// =====================================================
// ERROR HELPERS
// =====================================================

const apiError = (statusCode, message) => {
  const error = new Error(message);

  error.statusCode = statusCode;

  return error;
};

const handleError = (res, error, message) => {
  console.error(message, error);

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
      message: "Duplicate RFQ number",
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
// AUTHENTICATED USER CONTEXT
// =====================================================

const getUserContext = (req) => {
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
    !user.is_active
  ) {
    throw apiError(
      403,
      "Employee access required"
    );
  }

  if (
    user.id === undefined ||
    user.id === null ||
    !user.company_id ||
    !user.branch_id
  ) {
    throw apiError(
      403,
      "Invalid company or branch assignment"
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
  const context = getUserContext(req);

  if (
    context.role !== "super_admin" ||
    req.user.is_active === false
  ) {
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

const isValidUUID = (id) => {
  return (
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  );
};

const validateId = (id) => {
  if (!isValidUUID(id)) {
    throw apiError(400, "Invalid RFQ ID");
  }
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
// GET ALLOWED FIELDS
// =====================================================

const getAllowedFields = (body) => {
  const data = {};

  for (const field of allowedFields) {
    if (
      !Object.prototype.hasOwnProperty.call(
        body,
        field
      )
    ) {
      continue;
    }

    const value = body[field];

    if (
      value !== null &&
      typeof value !== "string"
    ) {
      throw apiError(
        400,
        `${field} must be a string`
      );
    }

    data[field] =
      typeof value === "string"
        ? (
            field === "requiredBy" &&
            !value.trim()
              ? null
              : value.trim()
          )
        : value;
  }

  return data;
};

// =====================================================
// VALIDATE BASIC RFQ DATA
// =====================================================

const validateRFQData = (data) => {
  if (!isValidDate(data.rfqDate)) {
    throw apiError(
      400,
      "Valid RFQ date is required"
    );
  }

  // Company Name is optional
  // Delivery Address is optional
  // Required By Date is optional

  if (
    data.requiredBy !== undefined &&
    data.requiredBy !== null &&
    data.requiredBy !== ""
  ) {
    if (!isValidDate(data.requiredBy)) {
      throw apiError(
        400,
        "Valid required by date is required"
      );
    }

    if (data.requiredBy < data.rfqDate) {
      throw apiError(
        400,
        "Required by date cannot be before RFQ date"
      );
    }
  }

  if (
    data.supplierGstin &&
    (
      typeof data.supplierGstin !== "string" ||
      !/^[0-9A-Z]{15}$/.test(
        data.supplierGstin.toUpperCase()
      )
    )
  ) {
    throw apiError(
      400,
      "GSTIN must contain 15 alphanumeric characters"
    );
  }
};

// =====================================================
// PREPARE RFQ MATERIALS
// =====================================================

const prepareMaterials = (
  items,
  existingItems = []
) => {
  const prepared = prepareRFQItems(
    items,
    existingItems
  );

  prepared.forEach((item, index) => {
    const quantity = Number(item.quantity);

    if (
      Number(quantity.toFixed(3)) !== quantity ||
      !Number.isSafeInteger(
        Math.round(quantity * 1000)
      )
    ) {
      throw apiError(
        400,
        `Invalid quantity precision at row ${index + 1}`
      );
    }
  });

  return prepared;
};

// =====================================================
// CHECK MATERIAL RECEIVING
// =====================================================

const hasReceivedMaterial = (rfq) => {
  const items = Array.isArray(rfq.items)
    ? rfq.items
    : [];

  return items.some(
    (item) =>
      Number(item.receivedQuantity || 0) > 0
  );
};

// =====================================================
// CHECK GRN CONVERSION ELIGIBILITY
// =====================================================

const canConvertToGRN = (
  rfq,
  context,
  reservations = new Map()
) => {
  if (
    context.role !== "employee" ||
    !(
      context.permissions?.sales === true ||
      context.permissions?.purchase === true
    )
  ) {
    return false;
  }

  if (
    !rfq.companyId ||
    !rfq.branchId ||

    String(rfq.companyId) !== context.companyId ||

    String(rfq.branchId) !== context.branchId ||

    rfq.approvalStatus !== "approved" ||

    rfq.status === "completed"
  ) {
    return false;
  }

  const items = Array.isArray(rfq.items)
    ? rfq.items
    : [];

  return items.some(
    (item) =>
      getItemQuantities(
        item,
        reservations
      ).availableQuantity > 0
  );
};

// =====================================================
// FORMAT RFQ RESPONSE
// =====================================================

const formatRFQ = (
  rfq,
  context,
  reservations = new Map()
) => {
  const data = rfq.toJSON();

  data.createdAt =
    data.createdAt ?? data.created_at;

  data.updatedAt =
    data.updatedAt ?? data.updated_at;

  delete data.created_at;
  delete data.updated_at;

  const items = Array.isArray(data.items)
    ? data.items
    : [];

  data.items = items.map((item) => ({
    itemId: item.itemId,
    itemCode: item.itemCode,

    brand: item.brand || "",
    family: item.family || "",
    hsnCode: item.hsnCode || "",

    materialDescription:
      item.materialDescription,

    quantity: Number(item.quantity),

    uom: item.uom,

    receivedQuantity: Number(
      item.receivedQuantity || 0
    ),

    ...getItemQuantities(
      item,
      reservations
    ),
  }));

  data.scopeAssigned = Boolean(
    data.companyId && data.branchId
  );

  data.canConvertToGRN = canConvertToGRN(
    data,
    context,
    reservations
  );

  return data;
};

// =====================================================
// PAGINATION
// =====================================================

const getPagination = (query) => {
  const page = Number(query.page || 1);

  const limit = Number(query.limit || 10);

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger((page - 1) * limit)
  ) {
    throw apiError(
      400,
      "Invalid pagination parameters"
    );
  }

  return {
    page,
    limit,
    offset: (page - 1) * limit,
  };
};

// =====================================================
// COMMON RFQ LIST FUNCTION
// =====================================================

const fetchRFQs = async (
  req,
  res,
  pendingOnly = false
) => {
  const context = getUserContext(req);

  const {
    page,
    limit,
    offset,
  } = getPagination(req.query);

  const where = getScope(context);

  if (pendingOnly) {
    requireSuperAdmin(req);

    where.approvalStatus = "pending";
  } else if (req.query.approvalStatus) {
    if (
      !approvalStatuses.includes(
        req.query.approvalStatus
      )
    ) {
      throw apiError(
        400,
        "Invalid approval status"
      );
    }

    where.approvalStatus =
      req.query.approvalStatus;
  }

  if (req.query.status) {
    if (
      !receivingStatuses.includes(
        req.query.status
      )
    ) {
      throw apiError(
        400,
        "Invalid receiving status"
      );
    }

    where.status = req.query.status;
  }

  if (req.query.companyName !== undefined) {
    if (
      typeof req.query.companyName !== "string"
    ) {
      throw apiError(
        400,
        "Invalid company name"
      );
    }

    where.companyName =
      req.query.companyName.trim();
  }

  const { count, rows } =
    await RFQ.findAndCountAll({
      where,
      limit,
      offset,

      order: [
        [sequelize.col("created_at"), "DESC"],
        ["id", "DESC"],
      ],
    });

  const reservations =
    await getGRNReservations(
      GRN,
      rows.map((rfq) => rfq.id)
    );

  return res.status(200).json({
    success: true,
    message: "RFQs fetched successfully",

    data: rows.map((rfq) =>
      formatRFQ(
        rfq,
        context,
        reservations.get(rfq.id)
      )
    ),

    pagination: {
      totalRecords: count,
      currentPage: page,
      totalPages: Math.ceil(count / limit),
      limit,
    },
  });
};

// =====================================================
// 1. CREATE RFQ
// POST /api/rfq
// =====================================================

exports.createRFQ = async (req, res) => {
  try {
    const context = getUserContext(req);

    if (
      context.role !== "employee" ||
      context.permissions.purchase !== true
    ) {
      throw apiError(
        403,
        "Purchase permission required"
      );
    }

    const body = req.body || {};

    const data = getAllowedFields(body);

    if (data.rfqDate === undefined) {
      data.rfqDate = getCurrentDate();
    }

    validateRFQData(data);

    if (data.supplierGstin) {
      data.supplierGstin =
        data.supplierGstin.toUpperCase();
    }

    const items = prepareMaterials(body.items);

    const rfqNumber =
      await generateRFQNumber();

    const rfq = await RFQ.create({
      ...data,

      rfqNumber,

      items,

      companyId: context.companyId,
      branchId: context.branchId,

      approvalStatus: "pending",

      status: "pending",

      createdBy: context.userId,
    });

    return res.status(201).json({
      success: true,

      message:
        "RFQ created and submitted for Super Admin approval",

      data: formatRFQ(rfq, context),
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to create RFQ"
    );
  }
};

// =====================================================
// 2. GET ALL RFQs
// GET /api/rfq
// =====================================================

exports.getAllRFQs = async (req, res) => {
  try {
    return await fetchRFQs(req, res);
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to fetch RFQs"
    );
  }
};

// =====================================================
// 3. GET SINGLE RFQ
// GET /api/rfq/:id
// =====================================================

exports.getRFQById = async (req, res) => {
  try {
    const context = getUserContext(req);

    const { id } = req.params;

    validateId(id);

    const rfq = await RFQ.findOne({
      where: {
        id,
        ...getScope(context),
      },
    });

    if (!rfq) {
      throw apiError(404, "RFQ not found");
    }

    const reservations =
      await getGRNReservations(
        GRN,
        [rfq.id]
      );

    return res.status(200).json({
      success: true,

      message: "RFQ fetched successfully",

      data: formatRFQ(
        rfq,
        context,
        reservations.get(rfq.id)
      ),
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to fetch RFQ"
    );
  }
};

// =====================================================
// 4. UPDATE RFQ
// PUT /api/rfq/:id
// =====================================================

exports.updateRFQ = async (req, res) => {
  try {
    const context = getUserContext(req);

    if (
      context.role !== "employee" ||
      context.permissions.purchase !== true
    ) {
      throw apiError(
        403,
        "Purchase permission required"
      );
    }

    const { id } = req.params;

    const body = req.body || {};

    validateId(id);

    const rfq = await sequelize.transaction(
      async (transaction) => {
        const record = await RFQ.findOne({
          where: {
            id,
            ...getScope(context),
            createdBy: context.userId,
          },

          transaction,

          lock: transaction.LOCK.UPDATE,
        });

        if (!record) {
          throw apiError(
            404,
            "RFQ not found"
          );
        }

        if (
          record.approvalStatus !== "pending"
        ) {
          throw apiError(
            409,
            "Only pending approval RFQs can be edited"
          );
        }

        if (
          record.status !== "pending" ||
          hasReceivedMaterial(record)
        ) {
          throw apiError(
            409,
            "RFQ cannot be updated after material receiving"
          );
        }

        const data = getAllowedFields(body);

        const mergedData = {
          ...record.toJSON(),
          ...data,
        };

        validateRFQData(mergedData);

        if (data.supplierGstin) {
          data.supplierGstin =
            data.supplierGstin.toUpperCase();
        }

        if (
          Object.prototype.hasOwnProperty.call(
            body,
            "items"
          )
        ) {
          data.items = prepareMaterials(
            body.items,
            record.items || []
          );
        }

        if (!Object.keys(data).length) {
          throw apiError(
            400,
            "No valid fields to update"
          );
        }

        await record.update(
          data,
          { transaction }
        );

        return record;
      }
    );

    return res.status(200).json({
      success: true,

      message: "RFQ updated successfully",

      data: formatRFQ(rfq, context),
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to update RFQ"
    );
  }
};

// =====================================================
// 5. GET PENDING RFQs — SUPER ADMIN
// GET /api/rfq/admin/pending
// =====================================================

exports.getPendingRFQs = async (req, res) => {
  try {
    requireSuperAdmin(req);

    return await fetchRFQs(
      req,
      res,
      true
    );
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to fetch pending RFQs"
    );
  }
};

// =====================================================
// 6. APPROVE RFQ — SUPER ADMIN
// PATCH /api/rfq/:id/approve
// =====================================================

exports.approveRFQ = async (req, res) => {
  try {
    const context = requireSuperAdmin(req);

    const { id } = req.params;

    validateId(id);

    const rfq = await sequelize.transaction(
      async (transaction) => {
        const record = await RFQ.findByPk(
          id,
          {
            transaction,

            lock: transaction.LOCK.UPDATE,
          }
        );

        if (!record) {
          throw apiError(404, "RFQ not found");
        }

        if (
          !record.companyId ||
          !record.branchId
        ) {
          throw apiError(
            409,
            "Company and branch mapping required for this legacy RFQ"
          );
        }

        if (record.approvalStatus !== "pending") {
          throw apiError(
            409,
            "RFQ has already been reviewed"
          );
        }

        if (
          record.status !== "pending" ||
          hasReceivedMaterial(record)
        ) {
          throw apiError(
            409,
            "RFQ already has material receiving activity"
          );
        }

        await record.update(
          {
            approvalStatus: "approved",

            approvedBy: context.userId,

            approvedAt: new Date(),

            rejectedBy: null,
            rejectedAt: null,
            rejectionReason: null,
          },
          { transaction }
        );

        return record;
      }
    );

    return res.status(200).json({
      success: true,

      message: "RFQ approved successfully",

      data: formatRFQ(rfq, context),
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to approve RFQ"
    );
  }
};

// =====================================================
// 7. REJECT RFQ — SUPER ADMIN
// PATCH /api/rfq/:id/reject
// =====================================================

exports.rejectRFQ = async (req, res) => {
  try {
    const context = requireSuperAdmin(req);

    const { id } = req.params;

    validateId(id);

    const rejectionReason =
      req.body?.rejectionReason;

    if (
      typeof rejectionReason !== "string" ||
      !rejectionReason.trim()
    ) {
      throw apiError(
        400,
        "Rejection reason is required"
      );
    }

    const rfq = await sequelize.transaction(
      async (transaction) => {
        const record = await RFQ.findByPk(
          id,
          {
            transaction,

            lock: transaction.LOCK.UPDATE,
          }
        );

        if (!record) {
          throw apiError(
            404,
            "RFQ not found"
          );
        }

        if (
          record.approvalStatus !== "pending"
        ) {
          throw apiError(
            409,
            "RFQ has already been reviewed"
          );
        }

        if (
          record.status !== "pending" ||
          hasReceivedMaterial(record)
        ) {
          throw apiError(
            409,
            "RFQ already has material receiving activity"
          );
        }

        await record.update(
          {
            approvalStatus: "rejected",

            rejectedBy: context.userId,

            rejectedAt: new Date(),

            rejectionReason:
              rejectionReason.trim(),

            approvedBy: null,
            approvedAt: null,
          },
          { transaction }
        );

        return record;
      }
    );

    return res.status(200).json({
      success: true,

      message: "RFQ rejected successfully",

      data: formatRFQ(rfq, context),
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to reject RFQ"
    );
  }
};

// =====================================================
// 8. GRN POPUP AUTO-FILL
// GET /api/rfq/:id/grn-preview
// =====================================================

exports.getGRNPreview = async (req, res) => {
  try {
    const context = getUserContext(req);

    const { id } = req.params;

    validateId(id);

    const rfq = await RFQ.findOne({
      where: {
        id,
        ...getScope(context),
      },
    });

    if (!rfq) {
      throw apiError(404, "RFQ not found");
    }

    const map = await getGRNReservations(
      GRN,
      [rfq.id]
    );

    const reservations = map.get(rfq.id);

    if (
      !canConvertToGRN(
        rfq,
        context,
        reservations
      )
    ) {
      throw apiError(
        409,
        "RFQ is not eligible for GRN conversion"
      );
    }

    const rfqData = formatRFQ(
      rfq,
      context,
      reservations
    );

    const items = rfqData.items
      .filter(
        (item) => item.availableQuantity > 0
      )
      .map((item) => ({
        // RFQ REFERENCE

        rfqItemId: item.itemId,

        // AUTO-FILLED DATA

        itemCode: item.itemCode,
        brand: item.brand,
        family: item.family,
        hsnCode: item.hsnCode,

        materialDescription:
          item.materialDescription,

        requiredQuantity:
          item.quantity,

        previouslyReceivedQuantity:
          item.receivedQuantity,

        pendingQuantity:
          item.pendingQuantity,

        reservedQuantity:
          item.reservedQuantity,

        availableQuantity:
          item.availableQuantity,

        quantity:
          item.availableQuantity,

        uom: item.uom,

        // ADDITIONAL INVENTORY DETAILS

        unitPrice: null,
        gstPercent: null,
        taxableAmount: null,
        gstAmount: null,
        totalAmount: null,

        category: "",
        subCategory: "",

        productName:
          item.materialDescription,

        materialGrade: "",
        color: "",
        insulationSheath: "",
        type: "",
        conductor: "",
        corePair: "",
        size: "",
        voltageGrade: "",
        standardIS: "",
        typicalPackingLength: "",
        usage: "",
        typicalApplication: "",
      }));

    return res.status(200).json({
      success: true,

      message: "GRN preview fetched successfully",

      data: {
        rfqId: rfqData.id,

        rfqNumber: rfqData.rfqNumber,

        rfqDate: rfqData.rfqDate,

        companyName: rfqData.companyName,

        companyId: rfqData.companyId,

        branchId: rfqData.branchId,

        referenceNumber:
          rfqData.referenceNumber,

        department:
          rfqData.department,

        requiredBy:
          rfqData.requiredBy,

        supplierName:
          rfqData.supplierName,

        supplierGstin:
          rfqData.supplierGstin,

        billingAddress:
          rfqData.billingAddress,

        deliveryAddress:
          rfqData.deliveryAddress,

        paymentTerms:
          rfqData.paymentTerms,

        remarks:
          rfqData.remarks,

        // GRN DETAILS

        invoiceNumber: "",

        invoiceFile: null,

        totalTaxableAmount: null,
        totalGstAmount: null,
        grandTotal: null,

        receivingDate: getCurrentDate(),

        approvalStatus: "approved",

        rfqApprovalStatus: "approved",

        grnApprovalStatus: "pending",

        items,
      },
    });
  } catch (error) {
    return handleError(
      res,
      error,
      "Failed to fetch GRN preview"
    );
  }
};
