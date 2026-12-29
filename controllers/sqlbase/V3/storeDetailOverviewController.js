const {
  QueryTypes,
  Transaction,
} = require("sequelize");

const {
  sequelize,
} = require("../../../model/SQL_Model");

// =====================================================
// STORE WISE DATA SCOPE
// =====================================================

const SCOPE = `
WITH stock_rows AS (

  SELECT
    s.*,

    NULLIF(
      UPPER(TRIM(s.unit)), ''
    ) AS dashboard_uom

  FROM public.stocks s

  WHERE s.branch_id = :branchId
),

receipt_rows AS (

  SELECT
    i.*,

    NULLIF(
      UPPER(TRIM(i.uom)), ''
    ) AS dashboard_uom

  FROM public.inventory_ins i

  WHERE i.company_id = :companyIdText

    AND i.branch_id = :branchIdText
),

movement_rows AS (

  SELECT

    m.*,

    NULLIF(
      UPPER(TRIM(s.unit)), ''
    ) AS dashboard_uom

  FROM public.stock_movements m

  LEFT JOIN public.stocks s

    ON s.id = m.stock_id

    AND s.branch_id IN (

      SELECT id

      FROM public.branches

      WHERE company_id = :companyId
    )

  WHERE m.branch_id = :branchId
)
`;

// =====================================================
// HELPER FUNCTIONS
// =====================================================

const num = (v) => Number(v ?? 0);

const round = (v, digits = 3) =>
  Number(num(v).toFixed(digits));

function validId(value) {

  if (
    !["string", "number"].includes(typeof value) ||
    !/^\d+$/.test(String(value))
  ) {
    return null;
  }

  const id = Number(value);

  return Number.isInteger(id) &&
    id > 0 &&
    id <= 2147483647

    ? id

    : null;
}

// =====================================================
// GET SINGLE STORE DETAIL OVERVIEW
// =====================================================

exports.getStoreDetailOverview = async (req, res) => {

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

    const companyId = validId(
      req.params.companyId
    );

    const branchId = validId(
      req.params.branchId
    );

    const period =
      req.query.period ?? "weekly";

    const requestedUom =
      req.query.uom;

    // ===============================================
    // VALIDATION
    // ===============================================

    if (
      !companyId ||
      !branchId ||

      !["weekly", "monthly"].includes(period) ||

      (
        requestedUom !== undefined &&

        (
          typeof requestedUom !== "string" ||

          !requestedUom.trim() ||

          requestedUom.trim().length > 100
        )
      )
    ) {

      return res.status(400).json({

        success: false,

        message:
          "Invalid companyId, branchId, period or uom",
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
        };

        const select = (sql, extra = {}) =>

          sequelize.query(sql, {

            replacements: {
              ...params,
              ...extra,
            },

            transaction,

            type: QueryTypes.SELECT,
          });

        // ===========================================
        // 1. STORE AND COMPANY DETAILS
        // ===========================================

        const [store] = await select(`

          SELECT

            b.id,

            b.name,

            b.code,

            b.location,

            b.city,

            b.state,

            b.type,

            b.status,

            b.company_id,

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

        const [totals] = await select(

          SCOPE + `

          SELECT

            (
              SELECT COALESCE(

                SUM(
                  quantity::numeric * rate::numeric
                ),

                0
              )

              FROM stock_rows

            ) AS inventory_value,

            (
              SELECT COUNT(*)

              FROM public.rfqs

              WHERE company_id = :companyIdText

                AND branch_id = :branchIdText

                AND approval_status = 'pending'

            ) AS pending_rfqs,

            (
              SELECT COUNT(*)

              FROM public.grns

              WHERE company_id = :companyIdText

                AND branch_id = :branchIdText

                AND approval_status = 'approved'

                AND inventory_posted_at IS NOT NULL

            ) AS received_orders,

            (
              SELECT COUNT(*)

              FROM public.invoices

              WHERE branch_id = :branchId

                AND status IN ('final', 'paid')

            ) AS completed_orders,

            (
              SELECT COUNT(*)

              FROM stock_rows

              WHERE quantity > COALESCE(
                min_stock_level, 0
              )

                AND quantity > 0

            ) AS in_stock,

            (
              SELECT COUNT(*)

              FROM stock_rows

              WHERE quantity > 0

                AND quantity <= COALESCE(
                  min_stock_level, 0
                )

            ) AS low_stock,

            (
              SELECT COUNT(*)

              FROM stock_rows

              WHERE quantity <= 0

            ) AS out_of_stock,

            (
              SELECT SUM(taxable_amount)::text

              FROM receipt_rows

            ) AS purchase_receipt_value,

            (
              SELECT COUNT(*)

              FROM receipt_rows

              WHERE taxable_amount IS NULL

            ) AS unpriced_receipt_items,

            (
              SELECT COUNT(*)

              FROM movement_rows

              WHERE type = 'RETURN'

            ) AS unclassified_return_movements,

            (
              SELECT COUNT(*)

              FROM movement_rows

              WHERE type = 'OUT'

                AND dashboard_uom IS NULL

            ) AS unmapped_stock_out
        `);

        // ===========================================
        // 3. STOCK STATUS
        // ===========================================

        const counts = {

          inStock: num(
            totals.in_stock
          ),

          lowStock: num(
            totals.low_stock
          ),

          outOfStock: num(
            totals.out_of_stock
          ),
        };

        const totalStockRecords =

          counts.inStock +

          counts.lowStock +

          counts.outOfStock;

        const stockStatusData = [

          [
            "In Stock",
            counts.inStock
          ],

          [
            "Low Stock",
            counts.lowStock
          ],

          [
            "Out of Stock",
            counts.outOfStock
          ],

        ].map(([label, count]) => ({

          label,

          count,

          percentage: totalStockRecords

            ? round(
                count * 100 / totalStockRecords,
                2
              )

            : 0,
        }));

        // ===========================================
        // 4. AVAILABLE UNITS
        // ===========================================

        const unitRows = await select(

          SCOPE + `

          SELECT dashboard_uom AS uom

          FROM stock_rows

          WHERE dashboard_uom IS NOT NULL

          UNION

          SELECT dashboard_uom AS uom

          FROM receipt_rows

          WHERE dashboard_uom IS NOT NULL

          UNION

          SELECT dashboard_uom AS uom

          FROM movement_rows

          WHERE dashboard_uom IS NOT NULL

          ORDER BY uom
        `);

        const availableUoms = unitRows.map(
          (r) => r.uom
        );

        const uom =

          requestedUom?.trim().toUpperCase() ||

          (
            availableUoms.includes("PCS")

              ? "PCS"

              : availableUoms[0]
          ) ||

          null;

        // ===========================================
        // 5. WEEKLY OR MONTHLY INVENTORY GRAPH
        // ===========================================

        const bucket =

          period === "weekly"

            ? "week"

            : "month";

        const step =

          period === "weekly"

            ? "1 week"

            : "1 month";

        const back =

          period === "weekly"

            ? 3

            : 5;

        const chart = await select(

          SCOPE + `,

          calendar AS (

            SELECT gs::date AS start_date

            FROM generate_series(

              date_trunc(
                '${bucket}',
                timezone('Asia/Kolkata', NOW())
              )

              - ${back} * interval '${step}',

              date_trunc(
                '${bucket}',
                timezone('Asia/Kolkata', NOW())
              ),

              interval '${step}'

            ) AS t(gs)
          ),

          in_chart AS (

            SELECT

              date_trunc(
                '${bucket}',
                in_date::timestamp
              )::date AS bucket_date,

              SUM(quantity) AS stock_in

            FROM receipt_rows

            WHERE dashboard_uom = :uom

              AND in_date >= (

                SELECT MIN(start_date)

                FROM calendar
              )

              AND in_date <=
                timezone('Asia/Kolkata', NOW())::date

            GROUP BY 1
          ),

          movement_chart AS (

            SELECT

              date_trunc(

                '${bucket}',

                timezone(
                  'Asia/Kolkata',
                  created_at
                )

              )::date AS bucket_date,

              SUM(quantity::numeric) FILTER (

                WHERE type = 'OUT'

              ) AS stock_out,

              SUM(quantity::numeric) FILTER (

                WHERE type = 'SALE'

              ) AS sale_quantity,

              SUM(quantity::numeric) FILTER (

                WHERE type = 'IN'

              ) AS legacy_stock_in

            FROM movement_rows

            WHERE dashboard_uom = :uom

              AND created_at >= (

                SELECT MIN(start_date)::timestamp

                  AT TIME ZONE 'Asia/Kolkata'

                FROM calendar
              )

              AND created_at <= NOW()

            GROUP BY 1
          )

          SELECT

            to_char(
              c.start_date,
              'YYYY-MM-DD'
            ) AS start_date,

            to_char(

              c.start_date

              + interval '${step}'

              - interval '1 day',

              'YYYY-MM-DD'

            ) AS end_date,

            i.stock_in,

            m.stock_out,

            m.sale_quantity,

            m.legacy_stock_in

          FROM calendar c

          LEFT JOIN in_chart i

            ON i.bucket_date = c.start_date

          LEFT JOIN movement_chart m

            ON m.bucket_date = c.start_date

          ORDER BY c.start_date

        `, { uom });

        // ===========================================
        // 6. FINAL RESPONSE
        // ===========================================

        return {

          // COMPANY DETAILS

          company: {

            id: store.company_id,

            name: store.company_name,

            code: store.company_code,

            logo: store.logo,
          },

          // STORE DETAILS

          store: {

            branchId: store.id,

            storeName: store.name,

            storeCode: store.code,

            location: store.location,

            city: store.city,

            state: store.state,

            type: store.type,

            status: store.status,
          },

          // INVENTORY VALUE

          summary: {

            inventoryValue: round(
              totals.inventory_value,
              2
            ),

            currency: "INR",
          },

          // PURCHASE OVERVIEW

          purchaseOverview: {

            pendingRFQs: num(
              totals.pending_rfqs
            ),

            receivedOrders: num(
              totals.received_orders
            ),

            purchaseReturns: null,
          },

          // SALES OVERVIEW

          salesOverview: {

            pendingSOs: null,

            completedOrders: num(
              totals.completed_orders
            ),

            salesReturns: null,
          },

          // INVENTORY MANAGEMENT BAR GRAPH

          inventoryManagement: {

            period,

            uom,

            availableUoms,

            data: chart.map(
              (row, index) => ({

                label:

                  period === "weekly"

                    ? `Week ${index + 1}`

                    : row.start_date.slice(0, 7),

                startDate:
                  row.start_date,

                endDate:
                  row.end_date,

                stockIn: round(
                  row.stock_in
                ),

                stockOut: round(
                  row.stock_out
                ),

                saleQuantity: round(
                  row.sale_quantity
                ),

                legacyStockIn: round(
                  row.legacy_stock_in
                ),
              })
            ),
          },

          // STOCK STATUS DONUT GRAPH

          stockStatus: {

            totalStockRecords,

            ...counts,

            data: stockStatusData,
          },

          // DATA AVAILABILITY

          dataAvailability: {

            inventoryValueSource: "stocks",

            purchaseReceiptValue:

              totals.purchase_receipt_value ?? null,

            unpricedReceiptItems: num(
              totals.unpriced_receipt_items
            ),

            purchaseReturnsImplemented: false,

            salesReturnsImplemented: false,

            salesOrdersImplemented: false,

            unclassifiedReturnMovements: num(
              totals.unclassified_return_movements
            ),

            unmappedStockOutCount: num(
              totals.unmapped_stock_out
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
        "Store detail overview fetched successfully",

      data,
    });

  } catch (error) {

    console.error(

      "Failed to fetch store detail overview:",

      error
    );

    return res.status(500).json({

      success: false,

      message:
        "Failed to fetch store detail overview",
    });
  }
};
