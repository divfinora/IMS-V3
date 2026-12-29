const { QueryTypes, Transaction } = require("sequelize");

const { sequelize } = require("../../../model/SQL_Model");

// =====================================================
// COMPANY SCOPE
// =====================================================

const COMPANY_SCOPE = `
WITH company_branches AS (
  SELECT id, name, code, status
  FROM public.branches
  WHERE company_id = :companyId
)
`;

const SEARCH = `
  (
    :search = ''
    OR STRPOS(LOWER(b.name), LOWER(:search)) > 0
    OR STRPOS(LOWER(b.code), LOWER(:search)) > 0
  )
`;

// =====================================================
// HELPERS
// =====================================================

const number = (v) => Number(v ?? 0);

const money = (v) =>
  Number(number(v).toFixed(2));

const qty = (v) =>
  Number(number(v).toFixed(3));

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

// =====================================================
// GET STORE OVERVIEW
// =====================================================

exports.getStoreOverview = async (req, res) => {
  try {

    // AUTHENTICATION

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    // SUPER ADMIN ACCESS

    if (
      req.user.role !== "super_admin" ||
      req.user.is_active === false
    ) {
      return res.status(403).json({
        success: false,
        message: "Super Admin access required",
      });
    }

    // PARAMETERS

    const companyId = positiveInt(
      req.params.companyId,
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

    const rawSearch = req.query.search ?? "";

    const rawUom = req.query.uom;

    // VALIDATION

    if (
      !companyId ||
      !page ||
      !limit ||
      typeof rawSearch !== "string" ||
      rawSearch.trim().length > 100 ||
      (
        rawUom !== undefined &&
        (
          typeof rawUom !== "string" ||
          !rawUom.trim() ||
          rawUom.trim().length > 100
        )
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid request parameters",
      });
    }

    const search = rawSearch.trim();

    const offset = (page - 1) * limit;

    // DATABASE TRANSACTION

    const data = await sequelize.transaction(
      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS.REPEATABLE_READ,
      },

      async (transaction) => {

        const params = {
          companyId,
          companyIdText: String(companyId),
          search,
          limit,
          offset,
        };

        const select = (sql, extra = {}) =>
          sequelize.query(sql, {
            replacements: {
              ...params,
              ...extra,
            },
            type: QueryTypes.SELECT,
            transaction,
          });

        // =============================================
        // 1. COMPANY DETAILS
        // =============================================

        const [company] = await select(`
          SELECT
            id,
            company_name

          FROM public.companies

          WHERE id = :companyId
        `);

        if (!company) {
          return null;
        }

        // =============================================
        // 2. SUMMARY CARDS
        // =============================================

        const [summary] = await select(
          COMPANY_SCOPE + `

          SELECT

            (
              SELECT COUNT(*)
              FROM company_branches
            ) AS total_stores,

            (
              SELECT COUNT(*)
              FROM company_branches
              WHERE status = 'ACTIVE'
            ) AS active_stores,

            (
              SELECT COUNT(*)

              FROM public.users u

              JOIN public.roles r
                ON r.id = u.role_id

              JOIN company_branches b
                ON b.id = u.branch_id

              WHERE r.name = 'employee'

            ) AS total_employees,

            (
              SELECT COUNT(*)

              FROM company_branches b

              WHERE ${SEARCH}

            ) AS filtered_stores
        `);

        // =============================================
        // 3. AVAILABLE UOM
        // =============================================

        const units = await select(
          COMPANY_SCOPE + `

          SELECT DISTINCT
            UPPER(TRIM(s.unit)) AS uom

          FROM public.stocks s

          JOIN company_branches b
            ON b.id = s.branch_id

          WHERE NULLIF(
            TRIM(s.unit), ''
          ) IS NOT NULL

          UNION

          SELECT DISTINCT
            UPPER(TRIM(i.uom)) AS uom

          FROM public.inventory_ins i

          JOIN company_branches b
            ON b.id::text = i.branch_id

          WHERE i.company_id = :companyIdText

            AND NULLIF(
              TRIM(i.uom), ''
            ) IS NOT NULL

          ORDER BY uom
        `);

        const availableUoms = units.map(
          (r) => r.uom
        );

        const uom =
          rawUom?.trim().toUpperCase() ||
          (
            availableUoms.includes("PCS")
              ? "PCS"
              : availableUoms[0]
          ) ||
          null;

        // =============================================
        // 4. STORE OVERVIEW
        // =============================================

        const rows = await select(
          COMPANY_SCOPE + `,

          page_branches AS (

            SELECT b.*

            FROM company_branches b

            WHERE ${SEARCH}

            ORDER BY LOWER(b.name), b.id

            LIMIT :limit OFFSET :offset
          ),

          stock_items AS (

            SELECT

              s.branch_id,

              COALESCE(
                'code:' ||
                  NULLIF(
                    UPPER(TRIM(s.item_code)), ''
                  ),

                'sku:' ||
                  NULLIF(
                    UPPER(TRIM(s.sku)), ''
                  ),

                'stock:' || s.id::text

              ) AS item_key

            FROM public.stocks s

            JOIN page_branches b
              ON b.id = s.branch_id

            UNION

            SELECT

              b.id AS branch_id,

              COALESCE(
                'code:' ||
                  NULLIF(
                    UPPER(TRIM(i.product_code)), ''
                  ),

                'receipt:' || i.id::text

              ) AS item_key

            FROM public.inventory_ins i

            JOIN page_branches b
              ON b.id::text = i.branch_id

            WHERE i.company_id = :companyIdText
          ),

          stock_summary AS (

            SELECT

              branch_id,

              COUNT(*) AS stock_items

            FROM stock_items

            GROUP BY branch_id
          ),

          purchase_summary AS (

            SELECT

              b.id AS branch_id,

              COUNT(*) AS total_purchases,

              COUNT(g.grand_total)
                AS priced_purchases,

              COUNT(*) FILTER (
                WHERE g.grand_total IS NULL
              ) AS unpriced_purchases,

              SUM(g.grand_total)
                AS purchase_amount

            FROM public.grns g

            JOIN page_branches b
              ON b.id::text = g.branch_id

            WHERE g.company_id = :companyIdText

              AND g.approval_status = 'approved'

              AND g.inventory_posted_at IS NOT NULL

            GROUP BY b.id
          ),

          sales_summary AS (

            SELECT

              v.branch_id,

              SUM(v.total_amount::numeric)
                AS sales_amount

            FROM public.invoices v

            JOIN page_branches b
              ON b.id = v.branch_id

            WHERE v.status IN ('final', 'paid')

            GROUP BY v.branch_id
          ),

          in_summary AS (

            SELECT

              b.id AS branch_id,

              SUM(i.quantity)
                AS stock_in

            FROM public.inventory_ins i

            JOIN page_branches b
              ON b.id::text = i.branch_id

            WHERE i.company_id = :companyIdText

              AND UPPER(TRIM(i.uom)) = :uom

            GROUP BY b.id
          ),

          out_summary AS (

            SELECT

              m.branch_id,

              SUM(m.quantity::numeric) FILTER (
                WHERE UPPER(TRIM(s.unit)) = :uom
              ) AS stock_out,

              COUNT(*) FILTER (
                WHERE s.id IS NULL
                OR NULLIF(TRIM(s.unit), '') IS NULL
              ) AS unmapped_stock_out

            FROM public.stock_movements m

            JOIN page_branches b
              ON b.id = m.branch_id

            LEFT JOIN public.stocks s
              ON s.id = m.stock_id

              AND s.branch_id IN (
                SELECT id FROM company_branches
              )

            WHERE m.type = 'OUT'

            GROUP BY m.branch_id
          )

          SELECT

            b.id,

            b.name,

            b.code,

            b.status,

            st.stock_items,

            p.total_purchases,

            p.priced_purchases,

            p.unpriced_purchases,

            p.purchase_amount,

            v.sales_amount,

            i.stock_in,

            o.stock_out,

            o.unmapped_stock_out

          FROM page_branches b

          LEFT JOIN stock_summary st
            ON st.branch_id = b.id

          LEFT JOIN purchase_summary p
            ON p.branch_id = b.id

          LEFT JOIN sales_summary v
            ON v.branch_id = b.id

          LEFT JOIN in_summary i
            ON i.branch_id = b.id

          LEFT JOIN out_summary o
            ON o.branch_id = b.id

          ORDER BY LOWER(b.name), b.id

        `, { uom });

        // =============================================
        // 5. FINAL RESPONSE
        // =============================================

        const total = number(
          summary.filtered_stores
        );

        return {

          companyId: company.id,

          companyName: company.company_name,

          currency: "INR",

          uom,

          availableUoms,

          summary: {

            totalStores: number(
              summary.total_stores
            ),

            activeStores: number(
              summary.active_stores
            ),

            totalEmployees: number(
              summary.total_employees
            ),
          },

          stores: rows.map((r) => {

            const totalPurchases = number(
              r.total_purchases
            );

            const pricedPurchases = number(
              r.priced_purchases
            );

            const unpricedPurchaseCount = number(
              r.unpriced_purchases
            );

            const purchase =
              totalPurchases > 0 &&
              pricedPurchases === 0
                ? null
                : money(r.purchase_amount);

            return {

              branchId: r.id,

              storeName: r.name,

              storeCode: r.code,

              status: r.status,

              stockItems: number(
                r.stock_items
              ),

              purchase,

              sales: money(
                r.sales_amount
              ),

              stockIn: qty(
                r.stock_in
              ),

              stockOut: qty(
                r.stock_out
              ),

              unpricedPurchaseCount,

              purchaseComplete:
                unpricedPurchaseCount === 0,

              unmappedStockOutCount: number(
                r.unmapped_stock_out
              ),
            };
          }),

          pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(
              total / limit
            ),
          },
        };
      }
    );

    if (!data) {
      return res.status(404).json({
        success: false,
        message: "Company not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Store overview fetched successfully",
      data,
    });

  } catch (error) {

    console.error(
      "Failed to fetch store overview:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to fetch store overview",
    });
  }
};