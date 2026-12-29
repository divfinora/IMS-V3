const {
  QueryTypes,
  Transaction,
} = require("sequelize");

const {
  sequelize,
} = require("../../../model/SQL_Model");

// =====================================================
// COMPANY AND STORE WISE DATA SCOPE
// =====================================================

const SCOPE = `
WITH store_stock AS (

  SELECT s.*

  FROM public.stocks s

  WHERE s.branch_id = :branchId
),

store_receipts AS (

  SELECT

    i.*,

    g.grn_number

  FROM public.inventory_ins i

  LEFT JOIN public.grns g

    ON g.id = i.grn_id

    AND g.company_id = :companyIdText

    AND g.branch_id = :branchIdText

  WHERE i.company_id = :companyIdText

    AND i.branch_id = :branchIdText

    AND (

      i.grn_id IS NULL

      OR (

        g.approval_status = 'approved'

        AND g.inventory_posted_at IS NOT NULL
      )
    )
)
`;

// =====================================================
// HELPER FUNCTIONS
// =====================================================

const num = (v) => Number(v ?? 0);

const rounded = (v, digits = 2) =>
  Number(num(v).toFixed(digits));

const nullableMoney = (v, digits = 2) =>
  v == null ? null : rounded(v, digits);

function positiveInt(value, fallback, max) {

  if (value === undefined) {
    return fallback;
  }

  if (
    !["string", "number"].includes(typeof value) ||
    !/^\d+$/.test(String(value))
  ) {
    return null;
  }

  const n = Number(value);

  return Number.isSafeInteger(n) &&
    n >= 1 &&
    n <= max

    ? n

    : null;
}

function validDate(value) {

  if (value === null) {
    return true;
  }

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const d = new Date(
    value + "T00:00:00.000Z"
  );

  return (
    Number.isFinite(d.getTime()) &&

    d.toISOString().slice(0, 10) === value
  );
}

// =====================================================
// INVENTORY IN MATERIAL LIST
// =====================================================

const RECEIPT_LIST = `

  SELECT

    i.id::text AS row_id,

    i.product_name AS item_name,

    i.product_code AS item_code,

    i.category,

    i.quantity::numeric AS quantity,

    i.hsn_code AS hsn_code,

    i.grn_number,

    i.unit_price AS unit_price,

    i.taxable_amount AS costing,

    i.uom,

    i.in_date AS entry_date,

    NULL::text AS stock_status,

    i.grn_id::text AS grn_id

  FROM store_receipts i
`;

// =====================================================
// CURRENT STOCK LIST
// =====================================================

const STOCK_LIST = `

  SELECT

    s.id::text AS row_id,

    s.item AS item_name,

    s.item_code,

    s.category,

    s.quantity::numeric AS quantity,

    s.hsn AS hsn_code,

    s.grn AS grn_number,

    s.rate::numeric AS unit_price,

    s.quantity::numeric * s.rate::numeric
      AS costing,

    s.unit AS uom,

    timezone(
      'Asia/Kolkata',
      s.created_at
    )::date AS entry_date,

    CASE

      WHEN s.quantity <= 0
        THEN 'out_of_stock'

      WHEN s.quantity <= COALESCE(
        s.min_stock_level, 0
      )
        THEN 'low_stock'

      ELSE 'in_stock'

    END AS stock_status,

    NULL::text AS grn_id

  FROM store_stock s
`;

// =====================================================
// GET STORE INVENTORY
// =====================================================

exports.getStoreInventory = async (req, res) => {

  try {

    // ===============================================
    // AUTHENTICATION
    // ===============================================

    if (!req.user) {

      return res.status(401).json({

        success: false,

        message: "Authentication required",
      });
    }

    // ===============================================
    // SUPER ADMIN VALIDATION
    // ===============================================

    if (
      req.user.role !== "super_admin" ||
      req.user.is_active === false
    ) {

      return res.status(403).json({

        success: false,

        message: "Super Admin access required",
      });
    }

    // ===============================================
    // REQUEST PARAMETERS
    // ===============================================

    const companyId = positiveInt(

      req.params.companyId,

      null,

      2147483647
    );

    const branchId = positiveInt(

      req.params.branchId,

      null,

      2147483647
    );

    const page = positiveInt(

      req.query.page,

      1,

      1000000
    );

    const limit = positiveInt(

      req.query.limit,

      10,

      100
    );

    // ===============================================
    // SEARCH AND FILTERS
    // ===============================================

    const search =
      req.query.search ?? "";

    const category =
      req.query.category ?? "";

    const uom =
      req.query.uom ?? "";

    const stockStatus =
      req.query.stockStatus ?? "";

    const view =

      req.query.view ??

      (
        stockStatus

          ? "stocks"

          : "receipts"
      );

    const fromDate =
      req.query.fromDate || null;

    const toDate =
      req.query.toDate || null;

    const validText = (v, max) =>

      typeof v === "string" &&

      v.trim().length <= max;

    // ===============================================
    // REQUEST VALIDATION
    // ===============================================

    if (

      !companyId ||

      !branchId ||

      !page ||

      !limit ||

      !validText(search, 150) ||

      !validText(category, 255) ||

      !validText(uom, 100) ||

      !["receipts", "stocks"].includes(view) ||

      ![
        "",
        "in_stock",
        "low_stock",
        "out_of_stock",
      ].includes(stockStatus) ||

      (
        view === "receipts" &&

        stockStatus !== ""
      ) ||

      !validDate(fromDate) ||

      !validDate(toDate) ||

      (
        fromDate &&

        toDate &&

        fromDate > toDate
      )
    ) {

      return res.status(400).json({

        success: false,

        message:
          "Invalid inventory filters, IDs or date range",
      });
    }

    // ===============================================
    // DATABASE TRANSACTION
    // ===============================================

    const data = await sequelize.transaction(

      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS.REPEATABLE_READ,
      },

      async (transaction) => {

        const params = {

          companyId,

          branchId,

          companyIdText:
            String(companyId),

          branchIdText:
            String(branchId),

          search:
            search.trim(),

          category:
            category.trim(),

          uom:
            uom.trim().toUpperCase(),

          stockStatus,

          fromDate,

          toDate,

          limit,

          offset:
            (page - 1) * limit,
        };

        const select = (sql) =>

          sequelize.query(sql, {

            replacements: params,

            transaction,

            type: QueryTypes.SELECT,
          });

        // ===========================================
        // 1. STORE DETAILS
        // ===========================================

        const [store] = await select(`

          SELECT

            b.id,

            b.name,

            b.code,

            b.location,

            b.status,

            b.city,

            b.state,

            c.id AS company_id,

            c.company_name,

            c.company_code,

            c.logo

          FROM public.branches b

          JOIN public.companies c

            ON c.id = b.company_id

          WHERE b.id = :branchId

            AND b.company_id = :companyId
        `);

        if (!store) {
          return null;
        }

        // ===========================================
        // 2. SUMMARY CARDS
        // ===========================================

        const [summary] = await select(

          SCOPE + `

          SELECT

            (
              SELECT COALESCE(

                SUM(
                  quantity::numeric * rate::numeric
                ),

                0
              )

              FROM store_stock

            ) AS total_stocks,

            (
              SELECT COUNT(*)

              FROM store_stock

              WHERE quantity > 0

                AND quantity <= COALESCE(
                  min_stock_level, 0
                )

            ) AS low_stock,

            (
              SELECT COUNT(*)

              FROM store_stock

              WHERE quantity <= 0

            ) AS out_of_stock,

            (
              SELECT SUM(taxable_amount)::text

              FROM store_receipts

            ) AS purchase_receipt_value,

            (
              SELECT COUNT(*)

              FROM store_receipts

              WHERE taxable_amount IS NULL

            ) AS unpriced_receipt_items
        `);

        // ===========================================
        // 3. TOTAL SKU = TOTAL UNIQUE CATEGORY
        // ===========================================

        const categories = await select(

          SCOPE + `

          SELECT MIN(category) AS category

          FROM (

            SELECT

              NULLIF(
                TRIM(category), ''
              ) AS category

            FROM store_stock

            UNION ALL

            SELECT

              NULLIF(
                TRIM(category), ''
              ) AS category

            FROM store_receipts

          ) x

          WHERE category IS NOT NULL

          GROUP BY LOWER(category)

          ORDER BY category
        `);

        const availableCategories =

          categories.map(
            (r) => r.category
          );

        // ===========================================
        // 4. AVAILABLE UNITS
        // ===========================================

        const units = await select(

          SCOPE + `

          SELECT

            UPPER(TRIM(unit)) AS uom

          FROM store_stock

          WHERE NULLIF(
            TRIM(unit), ''
          ) IS NOT NULL

          UNION

          SELECT

            UPPER(TRIM(uom)) AS uom

          FROM store_receipts

          WHERE NULLIF(
            TRIM(uom), ''
          ) IS NOT NULL

          ORDER BY uom
        `);

        // ===========================================
        // 5. SELECT INVENTORY SOURCE
        // ===========================================

        const listSql =

          view === "receipts"

            ? RECEIPT_LIST

            : STOCK_LIST;

        // ===========================================
        // 6. SEARCH AND FILTER QUERY
        // ===========================================

        const FILTERED = SCOPE + `,

          list_rows AS (

            ${listSql}
          ),

          filtered_rows AS (

            SELECT *

            FROM list_rows z

            WHERE (

              :search = ''

              OR STRPOS(

                LOWER(COALESCE(z.item_name, '')),

                LOWER(:search)

              ) > 0

              OR STRPOS(

                LOWER(COALESCE(z.item_code, '')),

                LOWER(:search)

              ) > 0

              OR STRPOS(

                LOWER(COALESCE(z.category, '')),

                LOWER(:search)

              ) > 0

              OR STRPOS(

                LOWER(COALESCE(z.hsn_code, '')),

                LOWER(:search)

              ) > 0

              OR STRPOS(

                LOWER(COALESCE(z.grn_number, '')),

                LOWER(:search)

              ) > 0
            )

            AND (

              :category = ''

              OR LOWER(
                TRIM(z.category)
              ) = LOWER(:category)
            )

            AND (

              :uom = ''

              OR UPPER(
                TRIM(z.uom)
              ) = :uom
            )

            AND (

              :stockStatus = ''

              OR z.stock_status = :stockStatus
            )

            AND (

              CAST(:fromDate AS date) IS NULL

              OR z.entry_date >=
                CAST(:fromDate AS date)
            )

            AND (

              CAST(:toDate AS date) IS NULL

              OR z.entry_date <=
                CAST(:toDate AS date)
            )
          )
        `;

        // ===========================================
        // 7. TOTAL RECORDS
        // ===========================================

        const [count] = await select(

          FILTERED + `

          SELECT COUNT(*) AS total

          FROM filtered_rows
        `);

        // ===========================================
        // 8. INVENTORY TABLE WITH AGING
        // ===========================================

        const rows = await select(

          FILTERED + `

          SELECT

            *,

            TO_CHAR(
              entry_date,
              'YYYY-MM-DD'
            ) AS date_text,

            GREATEST(

              timezone(
                'Asia/Kolkata',
                NOW()
              )::date - entry_date,

              0

            ) AS aging

          FROM filtered_rows

          ORDER BY

            entry_date DESC NULLS LAST,

            row_id DESC

          LIMIT :limit

          OFFSET :offset
        `);

        const total = num(count.total);

        // ===========================================
        // 9. FINAL RESPONSE
        // ===========================================

        return {

          company: {

            id: store.company_id,

            name: store.company_name,

            code: store.company_code,

            logo: store.logo,
          },

          store: {

            branchId: store.id,

            storeName: store.name,

            storeCode: store.code,

            location: store.location,

            city: store.city,

            state: store.state,

            status: store.status,
          },

          // SUMMARY CARDS

          summary: {

            totalSkus:
              availableCategories.length,

            totalCategories:
              availableCategories.length,

            totalStocks: rounded(
              summary.total_stocks
            ),

            currency: "INR",

            lowStock: num(
              summary.low_stock
            ),

            outOfStock: num(
              summary.out_of_stock
            ),
          },

          // AVAILABLE FILTERS

          filters: {

            availableCategories,

            availableUoms: units.map(
              (r) => r.uom
            ),

            availableViews: [
              "receipts",
              "stocks",
            ],
          },

          view,

          quantityType:

            view === "receipts"

              ? "received_quantity"

              : "current_balance",

          // INVENTORY TABLE

          items: rows.map((r) => ({

            id: r.row_id,

            itemName: r.item_name,

            itemCode: r.item_code,

            category: r.category,

            quantity: rounded(
              r.quantity,
              3
            ),

            uom: r.uom,

            hsnCode: r.hsn_code,

            grnNumber: r.grn_number,

            grnId: r.grn_id,

            pricePerPiece: nullableMoney(
              r.unit_price,
              4
            ),

            costing: nullableMoney(
              r.costing
            ),

            aging:

              r.entry_date == null

                ? null

                : num(r.aging),

            date: r.date_text,

            stockStatus:
              r.stock_status,
          })),

          // PAGINATION

          pagination: {

            total,

            page,

            limit,

            totalPages: Math.ceil(
              total / limit
            ),
          },

          // DATA SOURCE INFORMATION

          dataAvailability: {

            currentBalanceSource:
              "stocks",

            receiptSource:
              "inventory_ins",

            purchaseReceiptValue:

              summary.purchase_receipt_value
              ?? null,

            unpricedReceiptItems: num(
              summary.unpriced_receipt_items
            ),
          },
        };
      }
    );

    // ===============================================
    // STORE NOT FOUND
    // ===============================================

    if (!data) {

      return res.status(404).json({

        success: false,

        message:
          "Store not found in selected company",
      });
    }

    // ===============================================
    // SUCCESS RESPONSE
    // ===============================================

    return res.status(200).json({

      success: true,

      message:
        "Store inventory fetched successfully",

      data,
    });

  } catch (error) {

    console.error(

      "Failed to fetch store inventory:",

      error
    );

    return res.status(500).json({

      success: false,

      message:
        "Failed to fetch store inventory",
    });
  }
};