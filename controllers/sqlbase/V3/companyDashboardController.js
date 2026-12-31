const { QueryTypes, Transaction } = require("sequelize");

const { sequelize } = require("../../../model/SQL_Model");

// =====================================================
// COMPANY WISE DATA SCOPING
// =====================================================

const SCOPE = `
WITH company_branches AS (
  SELECT id, name, code, status
  FROM public.branches
  WHERE company_id = :companyId
),

stock_rows AS (
  SELECT
    s.*,
    NULLIF(UPPER(TRIM(s.unit)), '') AS dashboard_uom

  FROM public.stocks s

  JOIN company_branches b
    ON b.id = s.branch_id
),

in_rows AS (
  SELECT
    i.*,
    NULLIF(UPPER(TRIM(i.uom)), '') AS dashboard_uom

  FROM public.inventory_ins i

  JOIN company_branches b
    ON b.id::text = i.branch_id

  WHERE i.company_id = :companyIdText
),

movement_rows AS (
  SELECT
    m.*,
    s.dashboard_uom

  FROM public.stock_movements m

  JOIN company_branches b
    ON b.id = m.branch_id

  LEFT JOIN stock_rows s
    ON s.id = m.stock_id
),

posted_grns AS (
  SELECT
    g.id,
    g.branch_id

  FROM public.grns g

  JOIN company_branches b
    ON b.id::text = g.branch_id

  WHERE g.company_id = :companyIdText

    AND g.approval_status = 'approved'

    AND g.inventory_posted_at IS NOT NULL
)
`;

// =====================================================
// COMMON HELPERS
// =====================================================

const num = (value) => Number(value ?? 0);

const round = (value, places = 3) =>
  Number(value.toFixed(places));

// =====================================================
// GET COMPANY DASHBOARD
// =====================================================

exports.getCompanyDashboard = async (req, res) => {
  try {

    // =================================================
    // AUTHENTICATION
    // =================================================

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    // =================================================
    // SUPER ADMIN VALIDATION
    // =================================================

    if (
      req.user.role !== "super_admin" ||
      req.user.is_active === false
    ) {
      return res.status(403).json({
        success: false,
        message: "Super Admin access required",
      });
    }

    const companyId = Number(req.params.companyId);

    const period = req.query.period ?? "weekly";

    const requestedUom = req.query.uom;

    // =================================================
    // COMPANY ID VALIDATION
    // =================================================

    if (
      !/^\d+$/.test(String(req.params.companyId)) ||
      !Number.isInteger(companyId) ||
      companyId <= 0 ||
      companyId > 2147483647
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid company ID",
      });
    }

    // =================================================
    // PERIOD VALIDATION
    // =================================================

    if (!["weekly", "monthly"].includes(period)) {
      return res.status(400).json({
        success: false,
        message: "Period must be weekly or monthly",
      });
    }

    // =================================================
    // UOM VALIDATION
    // =================================================

    if (
      requestedUom !== undefined &&
      (
        typeof requestedUom !== "string" ||
        !requestedUom.trim() ||
        requestedUom.trim().length > 100
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid UOM",
      });
    }

    // =================================================
    // CONSISTENT DATABASE SNAPSHOT
    // =================================================

    const data = await sequelize.transaction(
      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS.REPEATABLE_READ,
      },

      async (transaction) => {
        const params = {
          companyId,
          companyIdText: String(companyId),
        };

        const select = (sql, extra = {}) =>
          sequelize.query(sql, {
            type: QueryTypes.SELECT,

            transaction,

            replacements: {
              ...params,
              ...extra,
            },
          });

        // =============================================
        // 1. COMPANY DETAILS
        // =============================================

        const [company] = await select(`
          SELECT
            id,
            company_name,
            company_code,
            logo,
            status

          FROM public.companies

          WHERE id = :companyId
        `);

        if (!company) {
          return null;
        }

        // =============================================
        // 2. AVAILABLE UNITS OF MEASUREMENT
        // =============================================

        const unitRows = await select(SCOPE + `
          SELECT dashboard_uom AS uom

          FROM stock_rows

          WHERE dashboard_uom IS NOT NULL

          UNION

          SELECT dashboard_uom AS uom

          FROM in_rows

          WHERE dashboard_uom IS NOT NULL

          ORDER BY uom
        `);

        const availableUoms = unitRows.map(
          (row) => row.uom
        );

        const uom =
          requestedUom?.trim().toUpperCase() ||
          (
            availableUoms.includes("PCS")
              ? "PCS"
              : availableUoms[0]
          ) ||
          null;

        // =============================================
        // 3. COMPANY WIDE TOTAL ITEMS AND QUANTITY
        // LEGACY STOCK + NEW GRN INVENTORY
        // =============================================

        const inventoryTotals = await select(SCOPE + `,

          stock_inventory AS (
            SELECT
              s.branch_id::text AS branch_id,

              COALESCE(
                'code:' ||
                  NULLIF(
                    UPPER(TRIM(s.item_code)),
                    ''
                  ),

                'sku:' ||
                  NULLIF(
                    UPPER(TRIM(s.sku)),
                    ''
                  ),

                'stock:' || s.id::text

              ) AS item_key,

              s.dashboard_uom,

              s.quantity::numeric AS quantity

            FROM stock_rows s
          ),

          receipt_inventory AS (
            SELECT
              i.branch_id::text AS branch_id,

              COALESCE(
                'code:' ||
                  NULLIF(
                    UPPER(TRIM(i.product_code)),
                    ''
                  ),

                'receipt:' || i.id::text

              ) AS item_key,

              i.dashboard_uom,

              i.quantity::numeric AS quantity

            FROM in_rows i

            WHERE i.grn_id IS NULL

              OR EXISTS (
                SELECT 1

                FROM posted_grns g

                WHERE g.id = i.grn_id

                  AND g.branch_id = i.branch_id
              )
          ),

          classified_receipts AS (
            SELECT
              i.*,

              EXISTS (
                SELECT 1

                FROM stock_inventory s

                WHERE s.branch_id = i.branch_id

                  AND s.item_key = i.item_key

                  AND s.dashboard_uom
                    IS NOT DISTINCT FROM i.dashboard_uom

              ) AS covered_by_stock

            FROM receipt_inventory i
          ),

          combined_inventory AS (

            SELECT
              branch_id,
              item_key,
              dashboard_uom,
              quantity

            FROM stock_inventory

            UNION ALL

            SELECT
              branch_id,
              item_key,
              dashboard_uom,
              quantity

            FROM classified_receipts

            WHERE NOT covered_by_stock
          )

          SELECT

            dashboard_uom AS uom,

            COALESCE(
              SUM(quantity),
              0
            ) AS quantity,

            (
              SELECT COUNT(DISTINCT item_key)

              FROM combined_inventory

            ) AS total_items,

            (
              SELECT COUNT(*)

              FROM classified_receipts

              WHERE covered_by_stock

            ) AS overlapping_receipt_items

          FROM combined_inventory

          GROUP BY dashboard_uom

          ORDER BY dashboard_uom NULLS LAST

        `);

        // TOTAL DISTINCT ITEMS IN COMPANY

        const totalItems = num(
          inventoryTotals[0]?.total_items
        );

        // TOTAL QUANTITY — ALL UNITS

        const totalQuantityByUom =
          inventoryTotals.map((row) => ({
            uom: row.uom ?? "Unknown UOM",

            quantity: round(
              num(row.quantity)
            ),
          }));

        // TOTAL QUANTITY FOR SELECTED UOM

        const totalQuantity = round(
          num(
            inventoryTotals.find(
              (row) => row.uom === uom
            )?.quantity
          )
        );

        // RECEIPTS WITH MATCHING STOCK RECORDS

        const overlappingReceiptItems = num(
          inventoryTotals[0]
            ?.overlapping_receipt_items
        );

        // =============================================
        // 4. PENDING RFQ APPROVALS
        // =============================================

        const [pending] = await select(`
          SELECT COUNT(*) AS total

          FROM public.rfqs

          WHERE company_id = :companyIdText

            AND approval_status = 'pending'
        `);

        // =============================================
        // 5. RECEIPT PRICING SUMMARY
        // =============================================

        const [receiptPricing] = await select(SCOPE + `
          SELECT

            SUM(taxable_amount)::text
              AS purchase_receipt_value,

            SUM(total_amount)::text
              AS receipt_invoice_value,

            COUNT(taxable_amount)
              AS priced_receipt_items,

            COUNT(*) FILTER (
              WHERE taxable_amount IS NULL
            ) AS unpriced_receipt_items

          FROM in_rows
        `);

        // =============================================
        // 6. STORE WISE INVENTORY DETAILS
        // =============================================

        const stores = await select(SCOPE + `,

          stock_summary AS (
            SELECT branch_id,

              SUM(quantity) FILTER (
                WHERE dashboard_uom = :uom
              ) AS stock_qty,

              SUM(
                quantity::numeric * rate::numeric
              ) AS inventory_value,

              COUNT(*) FILTER (
                WHERE quantity <= 0
              ) AS out_of_stock,

              COUNT(*) FILTER (
                WHERE quantity > 0
                AND quantity <= COALESCE(
                  min_stock_level,
                  0
                )
              ) AS low_stock,

              COUNT(*) FILTER (
                WHERE quantity > 0
                AND quantity > COALESCE(
                  min_stock_level,
                  0
                )
              ) AS in_stock

            FROM stock_rows

            GROUP BY branch_id
          ),

          input_summary AS (
            SELECT branch_id,

              SUM(quantity) FILTER (
                WHERE dashboard_uom = :uom
              ) AS stock_in,

              SUM(taxable_amount)::text
                AS purchase_receipt_value,

              SUM(total_amount)::text
                AS receipt_invoice_value,

              COUNT(taxable_amount)
                AS priced_receipt_items,

              COUNT(*) FILTER (
                WHERE taxable_amount IS NULL
              ) AS unpriced_receipt_items

            FROM in_rows

            GROUP BY branch_id
          ),

          purchase_summary AS (
            SELECT
              branch_id,

              COUNT(*) AS purchase

            FROM posted_grns

            GROUP BY branch_id
          ),

          movement_summary AS (
            SELECT branch_id,

              COUNT(*) FILTER (
                WHERE type = 'SALE'
              ) AS sale,

              SUM(quantity::numeric) FILTER (
                WHERE type = 'OUT'
                AND dashboard_uom = :uom
              ) AS stock_out,

              SUM(quantity::numeric) FILTER (
                WHERE type = 'SALE'
                AND dashboard_uom = :uom
              ) AS sale_quantity,

              SUM(quantity::numeric) FILTER (
                WHERE type = 'IN'
                AND dashboard_uom = :uom
              ) AS legacy_stock_in

            FROM movement_rows

            GROUP BY branch_id
          )

          SELECT
            b.id,
            b.name,
            b.code,
            b.status,

            s.stock_qty,
            s.inventory_value,
            s.in_stock,
            s.low_stock,
            s.out_of_stock,

            i.stock_in,
            i.purchase_receipt_value,
            i.receipt_invoice_value,
            i.priced_receipt_items,
            i.unpriced_receipt_items,

            p.purchase,

            m.sale,
            m.stock_out,
            m.sale_quantity,
            m.legacy_stock_in

          FROM company_branches b

          LEFT JOIN stock_summary s
            ON s.branch_id = b.id

          LEFT JOIN input_summary i
            ON i.branch_id = b.id::text

          LEFT JOIN purchase_summary p
            ON p.branch_id = b.id::text

          LEFT JOIN movement_summary m
            ON m.branch_id = b.id

          ORDER BY b.name, b.id

        `, { uom });

        // =============================================
        // 7. STOCK STATUS
        // =============================================

        const stockStatusCounts = {
          inStock: stores.reduce(
            (sum, s) => sum + num(s.in_stock),
            0
          ),

          lowStock: stores.reduce(
            (sum, s) => sum + num(s.low_stock),
            0
          ),

          outOfStock: stores.reduce(
            (sum, s) => sum + num(s.out_of_stock),
            0
          ),
        };

        const totalStockRecords = Object.values(
          stockStatusCounts
        ).reduce(
          (sum, count) => sum + count,
          0
        );

        const stockStatusData = [
          [
            "In Stock",
            stockStatusCounts.inStock,
          ],

          [
            "Low Stock",
            stockStatusCounts.lowStock,
          ],

          [
            "Out of Stock",
            stockStatusCounts.outOfStock,
          ],

        ].map(([label, count]) => ({
          label,

          count,

          percentage: totalStockRecords
            ? round(
                (count * 100) / totalStockRecords,
                2
              )
            : 0,
        }));

        // =============================================
        // 8. INVENTORY MANAGEMENT GRAPH
        // =============================================

        const bucket =
          period === "weekly"
            ? "week"
            : "month";

        const step =
          period === "weekly"
            ? "1 week"
            : "1 month";

        const periodsBack =
          period === "weekly"
            ? 3
            : 5;

        const chartRows = await select(SCOPE + `,

          calendar AS (
            SELECT gs::date AS start_date

            FROM generate_series(

              date_trunc(
                '${bucket}',
                timezone('Asia/Kolkata', NOW())
              )
              - ${periodsBack} * interval '${step}',

              date_trunc(
                '${bucket}',
                timezone('Asia/Kolkata', NOW())
              ),

              interval '${step}'

            ) AS t(gs)
          ),

          input_chart AS (
            SELECT

              date_trunc(
                '${bucket}',
                in_date::timestamp
              )::date AS bucket_date,

              SUM(quantity) AS stock_in

            FROM in_rows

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
                timezone('Asia/Kolkata', created_at)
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
                SELECT
                  MIN(start_date)::timestamp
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

          LEFT JOIN input_chart i
            ON i.bucket_date = c.start_date

          LEFT JOIN movement_chart m
            ON m.bucket_date = c.start_date

          ORDER BY c.start_date

        `, { uom });

        // =============================================
        // 9. RECENT ACTIVITIES
        // =============================================

        const activities = await select(SCOPE + `,

          activity_rows AS (

            SELECT
              'rfq:' || r.id::text || ':' ||
                e.event_type AS event_id,

              e.event_type,

              e.title,

              r.rfq_number AS description,

              r.branch_id,

              r.id::text AS reference_id,

              e.event_at

            FROM public.rfqs r

            CROSS JOIN LATERAL (
              VALUES

                (
                  'RFQ_CREATED',
                  'RFQ Created',
                  r.created_at
                ),

                (
                  'RFQ_APPROVED',
                  'RFQ Approved',
                  r.approved_at
                ),

                (
                  'RFQ_REJECTED',
                  'RFQ Rejected',
                  r.rejected_at
                )

            ) AS e(event_type, title, event_at)

            WHERE r.company_id = :companyIdText

            UNION ALL

            SELECT
              'grn:' || g.id::text || ':' ||
                e.event_type,

              e.event_type,

              e.title,

              g.grn_number,

              g.branch_id,

              g.id::text,

              e.event_at

            FROM public.grns g

            CROSS JOIN LATERAL (
              VALUES

                (
                  'GRN_CREATED',
                  'GRN Created',
                  g.created_at
                ),

                (
                  'GRN_APPROVED',
                  'GRN Approved',
                  g.approved_at
                ),

                (
                  'GRN_REJECTED',
                  'GRN Rejected',
                  g.rejected_at
                ),

                (
                  'INVENTORY_POSTED',
                  'Inventory Posted',
                  g.inventory_posted_at
                )

            ) AS e(event_type, title, event_at)

            WHERE g.company_id = :companyIdText

            UNION ALL

            SELECT
              'movement:' || m.id::text,

              'STOCK_' || m.type::text,

              'Stock ' || m.type::text,

              CONCAT(
                m.quantity,
                ' ',
                COALESCE(m.dashboard_uom, ''),
                ' | ',
                COALESCE(m.reference_no, '')
              ),

              m.branch_id::text,

              m.id::text,

              m.created_at

            FROM movement_rows m

            UNION ALL

            SELECT

              'branch:' || b.id::text,

              'STORE_CREATED',

              'Store Created',

              b.name,

              b.id::text,

              b.id::text,

              b.created_at

            FROM public.branches b

            WHERE b.company_id = :companyId
          )

          SELECT *

          FROM activity_rows

          WHERE event_at IS NOT NULL

          ORDER BY event_at DESC, event_id DESC

          LIMIT 10

        `);

        // =============================================
        // 10. FINAL DASHBOARD RESPONSE
        // =============================================

        return {

          // COMPANY INFORMATION

          company: {
            id: company.id,

            name: company.company_name,

            code: company.company_code,

            logo: company.logo,

            status: company.status,
          },

          // DASHBOARD CARDS — UPDATED

          summary: {
            totalStores: stores.length,

            // TOTAL DISTINCT COMPANY ITEMS

            totalItems,

            // TOTAL QUANTITY

            totalQuantity,

            totalQuantityUom: uom,

            totalQuantityByUom,

            // RECEIPTS COVERED BY LEGACY STOCK

            overlappingReceiptItems,

            activeStores: stores.filter(
              (s) => s.status === "ACTIVE"
            ).length,

            inventoryValue: round(
              stores.reduce(
                (sum, s) =>
                  sum + num(s.inventory_value),
                0
              ),
              2
            ),

            currency: "INR",

            pendingRFQs: num(pending.total),

            purchaseReceiptValue:
              receiptPricing.purchase_receipt_value ??
              null,

            receiptInvoiceValue:
              receiptPricing.receipt_invoice_value ??
              null,

            pricedReceiptItems: num(
              receiptPricing.priced_receipt_items
            ),

            unpricedReceiptItems: num(
              receiptPricing.unpriced_receipt_items
            ),
          },

          // INVENTORY MANAGEMENT BAR GRAPH

          inventoryManagement: {
            period,

            uom,

            availableUoms,

            data: chartRows.map(
              (row, index) => ({
                label:
  period === "weekly"
    ? "Week " + (index + 1)
    : row.start_date.slice(0, 7),

                startDate: row.start_date,

                endDate: row.end_date,

                stockIn: round(
                  num(row.stock_in)
                ),

                stockOut: round(
                  num(row.stock_out)
                ),

                saleQuantity: round(
                  num(row.sale_quantity)
                ),

                legacyStockIn: round(
                  num(row.legacy_stock_in)
                ),
              })
            ),
          },

          // STOCK STATUS DONUT GRAPH

          stockStatus: {
            totalStockRecords,

            ...stockStatusCounts,

            data: stockStatusData,
          },

          // STORE OVERVIEW TABLE

          storeOverview: stores.map((s) => ({
            branchId: s.id,

            storeName: s.name,

            storeCode: s.code,

            status: s.status,

            uom,

            stockQty: round(
              num(s.stock_qty)
            ),

            purchase: num(s.purchase),

            sale: num(s.sale),

            stockIn: round(
              num(s.stock_in)
            ),

            stockOut: round(
              num(s.stock_out)
            ),

            saleQuantity: round(
              num(s.sale_quantity)
            ),

            legacyStockIn: round(
              num(s.legacy_stock_in)
            ),

            inventoryValue: round(
              num(s.inventory_value),
              2
            ),

            purchaseReceiptValue:
              s.purchase_receipt_value ?? null,

            receiptInvoiceValue:
              s.receipt_invoice_value ?? null,

            pricedReceiptItems: num(
              s.priced_receipt_items
            ),

            unpricedReceiptItems: num(
              s.unpriced_receipt_items
            ),
          })),

          // RECENT ACTIVITIES

          recentActivities: activities.map((a) => ({
            id: a.event_id,

            type: a.event_type,

            title: a.title,

            description: a.description,

            branchId: a.branch_id,

            referenceId: a.reference_id,

            createdAt: a.event_at,
          })),

          // DATA SOURCE INFORMATION

          dataSources: {
            stockBalanceAndValue: "stocks",

            totalItems:
              "Distinct item codes from stocks and eligible inventory_ins",

            totalQuantity:
              "Stock balance preferred per branch/item/UOM; receipt-only items use received quantity",

            totalQuantityByUom:
              "All company stores; units are not mixed",

            overlappingReceiptItems:
              "Receipt rows excluded from quantity due to a matching stock balance",

            stockIn: "inventory_ins",

            stockOut: "stock_movements (OUT)",

            purchase:
              "approved and posted GRN count",

            sale:
              "SALE movement count",

            periodTimezone:
              "Asia/Kolkata",

            purchaseReceiptValue:
              "inventory_ins.taxable_amount (historical receipts, excluding GST)",

            receiptInvoiceValue:
              "inventory_ins.total_amount (historical receipts, including GST)",

            note:
              "Receipt totals exclude historical rows without prices. Current inventory value uses stocks only; no stock master synchronization is performed.",
          },
        };
      }
    );

    // =================================================
    // COMPANY NOT FOUND
    // =================================================

    if (!data) {
      return res.status(404).json({
        success: false,

        message: "Company not found",
      });
    }

    // =================================================
    // SUCCESS RESPONSE
    // =================================================

    return res.status(200).json({
      success: true,

      message:
        "Company dashboard fetched successfully",

      data,
    });

  } catch (error) {

    console.error(
      "Failed to fetch company dashboard:",
      error
    );

    return res.status(500).json({
      success: false,

      message:
        "Failed to fetch company dashboard",
    });
  }
};
