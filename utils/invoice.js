
"use strict";

const PDFDocument = require("pdfkit");
const path = require("node:path");

/* =====================================================
   LOGO CONFIGURATION
===================================================== */

const LOGO_LEFT = path.join(
  __dirname,
  "assets",
  "image1.png"
);

const LOGO_RIGHT = path.join(
  __dirname,
  "assets",
  "image2.png"
);

/* =====================================================
   HELPERS
===================================================== */

const hasValue = (value) =>
  value !== undefined &&
  value !== null &&
  String(value).trim() !== "";

const text = (value) =>
  hasValue(value) ? String(value) : "";

const first = (...values) =>
  values.find(hasValue) ?? "";

const plain = (obj) =>
  obj && typeof obj.get === "function"
    ? obj.get({ plain: true })
    : obj || {};

const join = (...values) =>
  values.filter(hasValue).join(", ");

/* =====================================================
   DATE FORMAT
===================================================== */

function formatDate(value) {
  if (!hasValue(value)) return "";

  const str = String(value);

  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str.split("-").reverse().join("-");
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleDateString("en-GB", {
    timeZone: "Asia/Kolkata",
  });
}

/* =====================================================
   AMOUNT HELPERS
===================================================== */

function numeric(value) {
  if (!hasValue(value)) return null;

  const number = Number(value);

  if (!Number.isFinite(number)) {
    throw new Error(`Invalid numeric value: ${value}`);
  }

  return number;
}

function toPaise(value) {
  const number = numeric(value);

  return number === null
    ? null
    : Math.round(number * 100);
}

function money(value) {
  const number = numeric(value);

  if (number === null) return "";

  return number.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatPaise(value) {
  return value === null ? "" : money(value / 100);
}

function sumValues(values) {
  if (
    !values.length ||
    values.some((value) => value === null)
  ) {
    return null;
  }

  return values.reduce(
    (sum, value) => sum + value,
    0
  );
}

/* =====================================================
   NUMBER TO WORDS
===================================================== */

function numberToWords(value) {
  if (!hasValue(value)) return "";

  const a = [
    "Zero",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];

  const b = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];

  function words(n) {
    if (n < 20) return a[n];

    if (n < 100) {
      return (
        b[Math.floor(n / 10)] +
        (n % 10 ? " " + words(n % 10) : "")
      );
    }

    const groups = [
      [10000000, "Crore"],
      [100000, "Lakh"],
      [1000, "Thousand"],
      [100, "Hundred"],
    ];

    for (const [size, label] of groups) {
      if (n >= size) {
        return (
          words(Math.floor(n / size)) +
          " " +
          label +
          (n % size
            ? " " + words(n % size)
            : "")
        );
      }
    }
  }

  const amount = toPaise(value);

  const absolute = Math.abs(amount);

  const rupees = Math.floor(absolute / 100);

  const paise = absolute % 100;

  return (
    (amount < 0 ? "Minus " : "") +
    "Rupees " +
    words(rupees) +
    (paise
      ? " and " + words(paise) + " Paise"
      : "") +
    " Only"
  );
}

/* =====================================================
   GST INVOICE PDF GENERATOR
===================================================== */

async function generateGSTInvoicePDF({
  branch,
  invoice,
  client,
  items,
  details = {},
}) {
  branch = plain(branch);
  invoice = plain(invoice);
  client = plain(client);

  if (!Array.isArray(items)) {
    throw new TypeError(
      "Invoice items must be an array"
    );
  }

  items = items.map(plain);

  /* =====================================================
     COMPANY DETAILS
  ===================================================== */

  const companyName = first(
    branch.name,
    branch.company_name
  );

  const branchAddress = first(
    details.billingFromAddress,
    join(
      branch.address,
      branch.city,
      branch.state,
      branch.pincode
    )
  );

  const registeredOffice = first(
    details.registeredOffice,
    branch.registered_office
  );

  const branchGST = first(
    branch.gst_number,
    branch.gstin
  );

  const cin = first(
    details.cin,
    branch.cin,
    branch.cin_number
  );

  /* =====================================================
     CLIENT DETAILS
  ===================================================== */

  const customerName = first(
    client.name,
    client.company_name
  );

  const customerCode = first(
    client.customer_code,
    client.client_code,
    client.code
  );

  const billingAddress = first(
    details.billingAddress,
    join(
      client.address,
      client.city,
      client.state,
      client.pincode
    )
  );

  // No automatic billing address fallback.

  const shippingName = first(
    details.shippingName,
    client.shipping_name
  );

  const shippingAddress = first(
    details.shippingAddress,
    client.shipping_address
  );

  const customerGST = first(
    client.gst_number,
    client.gstin
  );

  /* =====================================================
     INVOICE DETAILS
  ===================================================== */

  const invoiceDate = formatDate(
    first(
      invoice.invoice_date,
      invoice.created_at,
      invoice.createdAt
    )
  );

  const subtotalPaise = sumValues(
    items.map((item) => toPaise(item.subtotal))
  );

  const totalQty = sumValues(
    items.map((item) => numeric(item.quantity))
  );

  const gstPaise = toPaise(
    invoice.gst_amount
  );

  const totalPaise = toPaise(
    invoice.total_amount
  );

  const roundOffPaise =
    totalPaise !== null &&
    subtotalPaise !== null &&
    gstPaise !== null
      ? totalPaise - subtotalPaise - gstPaise
      : null;

  const adjustmentLabel = first(
    details.adjustmentLabel,
    roundOffPaise !== null &&
      Math.abs(roundOffPaise) > 100
      ? "Adjustment"
      : "Round Off"
  );

  /* =====================================================
     GST BREAKUP
  ===================================================== */

  const taxRows =
    Array.isArray(details.taxRows) &&
    details.taxRows.length > 0
      ? details.taxRows.map((tax) => ({
          label: text(tax.label),
          amount: toPaise(tax.amount),
        }))
      : [
          {
            label: first(
              details.gstLabel,
              "GST"
            ),
            amount: gstPaise,
          },
        ];

  const taxSum = sumValues(
    taxRows.map((tax) => tax.amount)
  );

  if (
    taxSum !== null &&
    gstPaise !== null &&
    taxSum !== gstPaise
  ) {
    throw new Error(
      "Tax breakup does not match invoice GST amount"
    );
  }

  /* =====================================================
     DECLARATIONS
  ===================================================== */

  const declarations = details.declarations ?? [
    "1. This is a computer-generated document. No signature is required.",
    "2. Any dispute among the parties shall be settled subject to New Delhi jurisdiction only.",
    "3. The ownership of the consignment shall not be transferred to the consignee till receipt of the full payment.",
    "4. No warranty on burnt & physical damage.",
  ];

  if (!Array.isArray(declarations)) {
    throw new TypeError(
      "Declarations must be an array"
    );
  }

  /* =====================================================
     PDF DOCUMENT
  ===================================================== */

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 18,
      autoFirstPage: false,
      bufferPages: true,
    });

    const buffers = [];

    doc.on("data", (chunk) => {
      buffers.push(chunk);
    });

    doc.once("error", reject);

    doc.once("end", () => {
      resolve(Buffer.concat(buffers));
    });

    try {
      /* =====================================================
         PAGE CONFIGURATION
      ===================================================== */

      const X = 18;

      const TOP = 18;

      let W;
      let BOTTOM;
      let y;
      let widths;
      let edges;

      const headers = [
        "S. No",
        "Brand",
        "Family",
        "HSN No",
        "Code",
        "Material Description",
        "Qty",
        "UOM",
        "Rate",
        "Disc.",
        "Base Value",
      ];

      const ratios = [
        40,
        65,
        49,
        57,
        65,
        111,
        24,
        42,
        53,
        48,
        99,
      ];

      const ratioSum = ratios.reduce(
        (sum, value) => sum + value,
        0
      );

      /* =====================================================
         FONT STYLE
      ===================================================== */

      function style(
        size = 8,
        bold = false
      ) {
        doc
          .font(
            bold
              ? "Helvetica-Bold"
              : "Helvetica"
          )
          .fontSize(size)
          .fillColor("#111111");
      }

      function measure(
        value,
        width,
        {
          size = 8,
          bold = false,
          pad = 3,
        } = {}
      ) {
        style(size, bold);

        return doc.heightOfString(
          text(value),
          {
            width: Math.max(
              1,
              width - 2 * pad
            ),
            lineGap: 0,
          }
        );
      }

      /* =====================================================
         DRAW TABLE CELL
      ===================================================== */

      function cell(
        value,
        x,
        cellY,
        width,
        height,
        {
          size = 8,
          bold = false,
          align = "left",
          valign = "middle",
          pad = 3,
          border = true,
        } = {}
      ) {
        if (cellY + height > BOTTOM + 1) {
          throw new Error(
            "Invoice cell exceeds page height"
          );
        }

        if (border) {
          doc
            .lineWidth(0.65)
            .strokeColor("#151515")
            .rect(
              x,
              cellY,
              width,
              height
            )
            .stroke();
        }

        // Missing value: keep cell and border,
        // but do not print any text.

        if (!hasValue(value)) {
          return;
        }

        style(size, bold);

        const contentHeight = measure(
          value,
          width,
          {
            size,
            bold,
            pad,
          }
        );

        if (
          contentHeight >
          height - 2 * pad + 0.5
        ) {
          throw new Error(
            "Text exceeds invoice cell: " +
              text(value).slice(0, 50)
          );
        }

        const textY =
          cellY +
          Math.max(
            pad,
            valign === "top"
              ? pad
              : (height - contentHeight) / 2
          );

        doc.text(
          text(value),
          x + pad,
          textY,
          {
            width: Math.max(
              1,
              width - 2 * pad
            ),
            align,
            lineGap: 0,
          }
        );
      }

      function rowHeight(
        entries,
        minimum = 15
      ) {
        return Math.max(
          minimum,
          ...entries.map(
            ([value, width, options = {}]) =>
              measure(
                value,
                width,
                options
              ) +
              2 * (options.pad ?? 3)
          )
        );
      }

      /* =====================================================
         PAGE HEADER
      ===================================================== */

      function startPage(firstPage) {
        doc.addPage();

        W = doc.page.width - 2 * X;

        BOTTOM = doc.page.height - 24;

        widths = ratios.map(
          (value) =>
            (W * value) / ratioSum
        );

        edges = [X];

        for (const width of widths) {
          edges.push(
            edges[edges.length - 1] + width
          );
        }

        y = TOP;

        /* TAX INVOICE TITLE */

        const copyWidth = W * 0.24;

        cell(
          "TAX INVOICE",
          X,
          y,
          W - copyWidth,
          18,
          {
            bold: true,
            size: 10,
            align: "center",
          }
        );

        cell(
          first(
            details.copyLabel,
            "Office Copy"
          ),
          X + W - copyWidth,
          y,
          copyWidth,
          18,
          {
            bold: true,
            align: "right",
          }
        );

        y += 18;

        /* COMPANY HEADER WITH LOGOS */

        const logoWidth = 86;
        const logoHeight = 48;

        const centerWidth =
          W - 2 * logoWidth;

        const address =
          "Registered Office: " +
          text(registeredOffice);

        const headerHeight = Math.max(
          62,
          measure(
            companyName,
            centerWidth,
            {
              size: 9,
              bold: true,
            }
          ) +
            measure(
              address,
              centerWidth,
              {
                size: 7.3,
              }
            ) +
            17
        );

        doc
          .lineWidth(0.65)
          .rect(
            X,
            y,
            W,
            headerHeight
          )
          .stroke();

        /* LEFT LOGO */

        doc.image(
          first(
            details.logoLeft,
            LOGO_LEFT
          ),
          X + 4,
          y + (headerHeight - logoHeight) / 2,
          {
            fit: [
              logoWidth - 8,
              logoHeight,
            ],
            align: "center",
            valign: "center",
          }
        );

        /* RIGHT LOGO */

        doc.image(
          first(
            details.logoRight,
            LOGO_RIGHT
          ),
          X + W - logoWidth + 4,
          y + (headerHeight - logoHeight) / 2,
          {
            fit: [
              logoWidth - 8,
              logoHeight,
            ],
            align: "center",
            valign: "center",
          }
        );

        const nameHeight =
          measure(
            companyName,
            centerWidth,
            {
              size: 9,
              bold: true,
            }
          ) + 6;

        const addressHeight =
          measure(
            address,
            centerWidth,
            { size: 7.3 }
          ) + 6;

        const startY =
          y +
          (
            headerHeight -
            nameHeight -
            addressHeight
          ) / 2;

        cell(
          companyName,
          X + logoWidth,
          startY,
          centerWidth,
          nameHeight,
          {
            size: 9,
            bold: true,
            align: "center",
            border: false,
          }
        );

        cell(
          address,
          X + logoWidth,
          startY + nameHeight,
          centerWidth,
          addressHeight,
          {
            size: 7.3,
            align: "center",
            border: false,
          }
        );

        y += headerHeight;

        /* CONTINUATION PAGE */

        if (!firstPage) {
          const reference =
            "Invoice: " +
            text(invoice.invoice_no) +
            "   |   Date: " +
            invoiceDate +
            "   |   " +
            text(customerName);

          const height = rowHeight(
            [
              [
                reference,
                W,
                {
                  size: 8,
                  bold: true,
                },
              ],
            ],
            25
          );

          cell(
            reference,
            X,
            y,
            W,
            height,
            {
              size: 8,
              bold: true,
            }
          );

          y += height;
        }
      }

      /* =====================================================
         BILLING AND INVOICE METADATA
      ===================================================== */

      function metadata() {
        const leftWidth = W * 0.63;

        const labelWidth = W * 0.169;

        const valueWidth =
          leftWidth - labelWidth;

        const rightWidth =
          W - leftWidth;

        const rightLabel =
          rightWidth * 0.385;

        const rightValue =
          rightWidth - rightLabel;

        const rightX = X + leftWidth;

        const boldStyle = {
          size: 7.6,
          bold: true,
        };

        const normalStyle = {
          size: 7.6,
        };

        function left(
          label,
          value,
          height,
          top = false
        ) {
          cell(
            label,
            X,
            y,
            labelWidth,
            height,
            {
              ...boldStyle,
              valign: top
                ? "top"
                : "middle",
            }
          );

          cell(
            value,
            X + labelWidth,
            y,
            valueWidth,
            height,
            {
              ...normalStyle,
              valign: top
                ? "top"
                : "middle",
            }
          );
        }

        function right(
          label,
          value,
          rowY,
          height
        ) {
          cell(
            label,
            rightX,
            rowY,
            rightLabel,
            height,
            boldStyle
          );

          cell(
            value,
            rightX + rightLabel,
            rowY,
            rightValue,
            height,
            normalStyle
          );
        }

        function pair(
          leftLabel,
          leftValue,
          rightLabelText,
          rightValueText,
          minimum = 15
        ) {
          const height = rowHeight(
            [
              [
                leftLabel,
                labelWidth,
                boldStyle,
              ],
              [
                leftValue,
                valueWidth,
                normalStyle,
              ],
              [
                rightLabelText,
                rightLabel,
                boldStyle,
              ],
              [
                rightValueText,
                rightValue,
                normalStyle,
              ],
            ],
            minimum
          );

          left(
            leftLabel,
            leftValue,
            height
          );

          right(
            rightLabelText,
            rightValueText,
            y,
            height
          );

          y += height;
        }

        function grouped(
          label,
          value,
          rightRows
        ) {
          const heights = rightRows.map(
            ([l, v, min = 15]) =>
              rowHeight(
                [
                  [l, rightLabel, boldStyle],
                  [v, rightValue, normalStyle],
                ],
                min
              )
          );

          const initialHeight =
            heights.reduce(
              (sum, h) => sum + h,
              0
            );

          const height = Math.max(
            initialHeight,
            measure(
              value,
              valueWidth,
              normalStyle
            ) + 6,
            measure(
              label,
              labelWidth,
              boldStyle
            ) + 6
          );

          heights[heights.length - 1] +=
            height - initialHeight;

          left(
            label,
            value,
            height,
            true
          );

          let currentY = y;

          rightRows.forEach(
            ([l, v], index) => {
              right(
                l,
                v,
                currentY,
                heights[index]
              );

              currentY += heights[index];
            }
          );

          y += height;
        }

        /* =====================================================
           BILLING FROM
        ===================================================== */

        const supplier = [
          companyName,
          branchAddress,
        ]
          .filter(hasValue)
          .join("\n");

        // Labels are always preserved.

        const cinEmail =
          "CIN No. " +
          text(cin) +
          "\nEmail: " +
          text(branch.email);

        const gstHeight = rowHeight(
          [
            [
              "GSTIN",
              rightLabel,
              boldStyle,
            ],
            [
              branchGST,
              rightValue,
              normalStyle,
            ],
          ],
          15
        );

        const supplierHeight = Math.max(
          44,
          measure(
            supplier,
            valueWidth,
            normalStyle
          ) + 6,
          measure(
            cinEmail,
            rightWidth,
            boldStyle
          ) +
            6 +
            gstHeight
        );

        left(
          "Billing From",
          supplier,
          supplierHeight,
          true
        );

        cell(
          cinEmail,
          rightX,
          y,
          rightWidth,
          supplierHeight - gstHeight,
          {
            ...boldStyle,
            align: "center",
          }
        );

        right(
          "GSTIN",
          branchGST,
          y + supplierHeight - gstHeight,
          gstHeight
        );

        y += supplierHeight;

        /* CUSTOMER CODE / INVOICE NO */

        pair(
          "Customer Code",
          customerCode,
          "Invoice No.",
          invoice.invoice_no
        );

        /* CUSTOMER NAME / DATE */

        pair(
          "Customer Name",
          customerName,
          "Invoice Date",
          invoiceDate
        );

        /* BILLING TO */

        grouped(
          "Billing To",
          [
            customerName,
            billingAddress,
          ]
            .filter(hasValue)
            .join("\n"),
          [
            [
              "SO No.",
              first(
                details.soNo,
                invoice.so_no
              ),
            ],
            [
              "SO Date",
              formatDate(
                first(
                  details.soDate,
                  invoice.so_date
                )
              ),
            ],
            [
              "Reference No.",
              first(
                details.referenceNo,
                invoice.quotation_no
              ),
            ],
          ]
        );

        /* PLACE OF SUPPLY */

        pair(
          "Place of Supply",
          first(
            details.placeOfSupply,
            invoice.place_of_supply
          ),
          "Bill To State Code",
          first(
            details.billToStateCode,
            client.state_code
          )
        );

        /* SHIPPING DETAILS */

        const reverseCharge = first(
          details.reverseCharge,
          invoice.reverse_charge
        );

        grouped(
          "Delivery / Shipping To",
          [
            shippingName,
            shippingAddress,
          ]
            .filter(hasValue)
            .join("\n"),
          [
            [
              "Ship To State Code",
              first(
                details.shipToStateCode,
                client.shipping_state_code
              ),
            ],
            [
              "Payment Term",
              first(
                details.paymentTerm,
                invoice.payment_term
              ),
              40,
            ],
            [
              "Reverse Charge",
              typeof reverseCharge === "boolean"
                ? reverseCharge
                  ? "YES"
                  : "NO"
                : reverseCharge,
            ],
          ]
        );

        /* CUSTOMER GST */

        pair(
          "Customer GSTIN",
          customerGST,
          "Other Term",
          first(
            details.otherTerm,
            invoice.other_term
          )
        );
      }

      /* =====================================================
         ITEMS TABLE HEADER
      ===================================================== */

      function tableHeader() {
        const options = {
          size: 7.1,
          bold: true,
          pad: 2,
          align: "center",
        };

        const height = rowHeight(
          headers.map(
            (header, index) => [
              header,
              widths[index],
              options,
            ]
          ),
          19
        );

        if (y + height > BOTTOM) {
          throw new Error(
            "Invoice header exceeds page height"
          );
        }

        headers.forEach(
          (header, index) => {
            cell(
              header,
              edges[index],
              y,
              widths[index],
              height,
              options
            );
          }
        );

        y += height;
      }

      /* =====================================================
         PRODUCT DATA MAPPING
      ===================================================== */

      function itemValues(
        item,
        index
      ) {
        const product = plain(
          item.product ||
            item.Product ||
            {}
        );

        const discount = first(
          item.discount_percent,
          product.discount_percent
        );

        return [
          index + 1,

          first(
            item.brand,
            product.brand
          ),

          first(
            item.family,
            product.family
          ),

          first(
            item.hsn,
            item.hsn_code,
            product.hsn,
            product.hsn_code
          ),

          first(
            item.code,
            item.product_code,
            product.code,
            product.product_code,
            product.sku
          ),

          first(
            item.product_name,
            product.product_name,
            product.name
          ),

          text(item.quantity),

          first(
            item.unit,
            item.uom,
            product.unit,
            product.uom
          ),

          money(item.unit_price),

          hasValue(discount)
            ? text(discount) + "%"
            : first(
                item.discount_display,
                product.discount_display
              ),

          money(item.subtotal),
        ];
      }

      function itemOptions(index) {
        return {
          size: 7.6,
          pad: 2.5,

          align: [
            1,
            2,
            3,
            4,
            5,
          ].includes(index)
            ? "left"
            : [8, 9, 10].includes(index)
              ? "right"
              : "center",
        };
      }

      /* =====================================================
         DRAW PRODUCT ROW
      ===================================================== */

      function drawItem(values) {
        const height = rowHeight(
          values.map(
            (value, index) => [
              value,
              widths[index],
              itemOptions(index),
            ]
          ),
          26
        );

        if (y + height > BOTTOM) {
          startPage(false);
          tableHeader();
        }

        if (y + height > BOTTOM) {
          throw new Error(
            "Product description exceeds page height"
          );
        }

        values.forEach(
          (value, index) => {
            cell(
              value,
              edges[index],
              y,
              widths[index],
              height,
              itemOptions(index)
            );
          }
        );

        y += height;
      }

      /* =====================================================
         TOTAL QUANTITY AND AMOUNT
      ===================================================== */

      function totalRow() {
        const options = {
          bold: true,
          align: "right",
        };

        const height = rowHeight(
          [
            [
              text(totalQty),
              widths[6],
              { bold: true },
            ],
            [
              formatPaise(subtotalPaise),
              widths[10],
              options,
            ],
          ],
          19
        );

        cell(
          "Total",
          X,
          y,
          edges[6] - X,
          height,
          {
            bold: true,
            align: "center",
          }
        );

        cell(
          text(totalQty),
          edges[6],
          y,
          widths[6],
          height,
          {
            bold: true,
            align: "center",
          }
        );

        cell(
          "",
          edges[7],
          y,
          edges[10] - edges[7],
          height
        );

        cell(
          formatPaise(subtotalPaise),
          edges[10],
          y,
          widths[10],
          height,
          options
        );

        y += height;
      }

      /* =====================================================
         SUMMARY / TAX / DECLARATION
      ===================================================== */

      function summary() {
        const leftWidth = W * 0.775;

        const rightWidth =
          W - leftWidth;

        const rightX = X + leftWidth;

        const amountWidth =
          rightWidth * 0.43;

        const labelWidth =
          rightWidth - amountWidth;

        const totalWords =
          totalPaise !== null
            ? numberToWords(
                totalPaise / 100
              )
            : "";

        const remarks = first(
          details.remarks,
          invoice.remarks
        );

        const leftRows = [
          [
            "Remarks : " + text(remarks),
            {
              size: 7.7,
            },
          ],
          [
            "Total Value in words : " +
              totalWords,
            {
              size: 7.7,
              bold: true,
            },
          ],
          [
            "Declaration",
            {
              size: 8,
              bold: true,
              align: "center",
            },
          ],

          ...declarations.map(
            (declaration) => [
              declaration,
              { size: 7.5 },
            ]
          ),
        ];

        const rightRows = [
          [
            "Total Taxable Value",
            subtotalPaise,
          ],

          ...taxRows.map(
            (tax) => [
              tax.label,
              tax.amount,
            ]
          ),
        ];

        const leftHeights =
          leftRows.map(
            ([value, options]) =>
              rowHeight(
                [
                  [
                    value,
                    leftWidth,
                    options,
                  ],
                ],
                16
              )
          );

        function taxRowHeight(
          label,
          amount,
          minimum = 17,
          bold = false
        ) {
          return rowHeight(
            [
              [
                label,
                labelWidth,
                {
                  size: 7.3,
                  bold: true,
                },
              ],
              [
                formatPaise(amount),
                amountWidth,
                {
                  size: 7.3,
                  bold,
                },
              ],
            ],
            minimum
          );
        }

        const rightHeights =
          rightRows.map(
            ([label, amount]) =>
              taxRowHeight(
                label,
                amount
              )
          );

        /* OPTIONAL BANK DETAILS */

        const hasBankDetails = [
          branch.bank_name,
          branch.bank_account,
          branch.ifsc,
        ].some(hasValue);

        const bankText =
          "Bank: " +
          text(branch.bank_name) +
          "\nA/C: " +
          text(branch.bank_account) +
          "\nIFSC: " +
          text(branch.ifsc);

        const bankHeight =
          hasBankDetails
            ? measure(
                bankText,
                leftWidth,
                {
                  size: 7.6,
                }
              ) + 10
            : 0;

        const leftHeight =
          leftHeights.reduce(
            (sum, h) => sum + h,
            0
          ) + bankHeight;

        const taxHeight =
          rightHeights.reduce(
            (sum, h) => sum + h,
            0
          );

        const adjustmentHeight =
          taxRowHeight(
            adjustmentLabel,
            roundOffPaise
          );

        const grandHeight =
          taxRowHeight(
            "Total Invoice Value",
            totalPaise,
            19,
            true
          );

        const bodyHeight = Math.max(
          leftHeight,
          taxHeight +
            adjustmentHeight +
            grandHeight,
          130
        );

        const totalHeight = rowHeight(
          [
            [
              text(totalQty),
              widths[6],
              { bold: true },
            ],
            [
              formatPaise(subtotalPaise),
              widths[10],
              { bold: true },
            ],
          ],
          19
        );

        const signatureHeight = 75;

        const requiredHeight =
          totalHeight +
          bodyHeight +
          signatureHeight;

        if (
          y + requiredHeight >
          BOTTOM
        ) {
          startPage(false);
          tableHeader();
        }

        if (
          y + requiredHeight >
          BOTTOM
        ) {
          throw new Error(
            "Invoice summary exceeds page height"
          );
        }

        totalRow();

        const summaryY = y;

        let leftY = summaryY;

        /* LEFT SUMMARY */

        leftRows.forEach(
          ([value, options], index) => {
            cell(
              value,
              X,
              leftY,
              leftWidth,
              leftHeights[index],
              options
            );

            leftY += leftHeights[index];
          }
        );

        if (hasBankDetails) {
          cell(
            bankText,
            X,
            leftY,
            leftWidth,
            bankHeight,
            {
              size: 7.6,
            }
          );

          leftY += bankHeight;
        }

        if (
          leftY <
          summaryY + bodyHeight
        ) {
          cell(
            "",
            X,
            leftY,
            leftWidth,
            summaryY +
              bodyHeight -
              leftY
          );
        }

        /* RIGHT TAX SUMMARY */

        let rightY = summaryY;

        function taxLine(
          label,
          amount,
          height,
          bold = false
        ) {
          cell(
            label,
            rightX,
            rightY,
            labelWidth,
            height,
            {
              size: 7.3,
              bold: true,
            }
          );

          cell(
            formatPaise(amount),
            rightX + labelWidth,
            rightY,
            amountWidth,
            height,
            {
              size: 7.3,
              bold,
              align: "right",
            }
          );

          rightY += height;
        }

        rightRows.forEach(
          ([label, amount], index) => {
            taxLine(
              label,
              amount,
              rightHeights[index]
            );
          }
        );

        const space =
          summaryY +
          bodyHeight -
          adjustmentHeight -
          grandHeight -
          rightY;

        if (space > 0) {
          cell(
            "",
            rightX,
            rightY,
            rightWidth,
            space
          );

          rightY += space;
        }

        /* ROUND OFF */

        taxLine(
          adjustmentLabel,
          roundOffPaise,
          adjustmentHeight
        );

        /* GRAND TOTAL */

        taxLine(
          "Total Invoice Value",
          totalPaise,
          grandHeight,
          true
        );

        y = summaryY + bodyHeight;

        /* =====================================================
           SIGNATURE SECTION
        ===================================================== */

        doc
          .lineWidth(0.65)
          .rect(
            X,
            y,
            W,
            signatureHeight
          )
          .stroke();

        cell(
          "For " + text(companyName),
          X,
          y,
          W,
          22,
          {
            bold: true,
            align: "right",
            border: false,
          }
        );

        cell(
          "Authorised Signatory",
          X,
          y + signatureHeight - 18,
          W,
          18,
          {
            bold: true,
            align: "right",
          }
        );

        y += signatureHeight;
      }

      /* =====================================================
         GENERATE INVOICE
      ===================================================== */

      startPage(true);

      metadata();

      tableHeader();

      items.forEach(
        (item, index) => {
          drawItem(
            itemValues(item, index)
          );
        }
      );

      /* KEEP FIVE ROWS LIKE EXCEL TEMPLATE */

      for (
        let index = items.length;
        index < 5;
        index++
      ) {
        drawItem(
          Array(headers.length).fill("")
        );
      }

      summary();

      /* =====================================================
         PAGE NUMBERS
      ===================================================== */

      const pages =
        doc.bufferedPageRange();

      for (
        let index = 0;
        index < pages.count;
        index++
      ) {
        doc.switchToPage(
          pages.start + index
        );

        style(7);

        const oldBottom =
          doc.page.margins.bottom;

        doc.page.margins.bottom = 0;

        doc.text(
          `Page ${index + 1} of ${pages.count}`,
          X,
          doc.page.height - 15,
          {
            width: W,
            align: "right",
            lineBreak: false,
          }
        );

        doc.page.margins.bottom =
          oldBottom;
      }

      doc.end();
    } catch (error) {
      reject(error);

      doc.destroy();
    }
  });
}

/* =====================================================
   EXPORT
===================================================== */

module.exports = generateGSTInvoicePDF;

module.exports.generateGSTInvoicePDF =
  generateGSTInvoicePDF;
