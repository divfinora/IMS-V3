const puppeteer = require("puppeteer");

// =====================================================
// HTML ESCAPE
// =====================================================

function escapeHTML(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[char]
  );
}

// =====================================================
// AMOUNT FORMAT
// =====================================================

function money(value) {
  return Number(value ?? 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

// =====================================================
// DATE FORMAT
// =====================================================

function formatDate(value) {
  if (!value) return "";

  return new Date(value)
    .toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
      timeZone: "Asia/Kolkata",
    })
    .replaceAll(" ", "-");
}

// =====================================================
// NUMBER TO INDIAN WORDS
// =====================================================

function numberToWords(number) {
  const ones = [
    "Zero", "One", "Two", "Three", "Four",
    "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen",
    "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
  ];

  const tens = [
    "", "", "Twenty", "Thirty", "Forty",
    "Fifty", "Sixty", "Seventy", "Eighty",
    "Ninety",
  ];

  if (number < 20) return ones[number];

  if (number < 100) {
    return (
      tens[Math.floor(number / 10)] +
      (number % 10
        ? " " + ones[number % 10]
        : "")
    );
  }

  const units = [
    [10000000, "Crore"],
    [100000, "Lakh"],
    [1000, "Thousand"],
    [100, "Hundred"],
  ];

  for (const [value, name] of units) {
    if (number >= value) {
      return (
        numberToWords(Math.floor(number / value)) +
        " " +
        name +
        (number % value
          ? " " + numberToWords(number % value)
          : "")
      );
    }
  }
}

function amountInWords(amount) {
  const paise = Math.round(Number(amount) * 100);

  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new Error("Invalid sales order amount");
  }

  const rupees = Math.floor(paise / 100);
  const remaining = paise % 100;

  return (
    "Rupees " +
    numberToWords(rupees) +
    (remaining
      ? " and " + numberToWords(remaining) + " Paise"
      : "") +
    " Only"
  );
}

// =====================================================
// GENERATE SALES ORDER PDF
// =====================================================

async function generateSOPDF({
  branch,
  salesOrder,
  client,
  items,
  details = {},
  logo = "",
}) {
  const e = escapeHTML;

  if (!Array.isArray(items) || !items.length) {
    throw new Error("Sales order items required");
  }

  const subtotal = Number(salesOrder.subtotal);
  const gstAmount = Number(salesOrder.gst_amount);
  const totalAmount = Number(salesOrder.total_amount);

  if (
    ![subtotal, gstAmount, totalAmount].every(
      (value) => Number.isFinite(value) && value >= 0
    )
  ) {
    throw new Error("Invalid sales order totals");
  }

  const roundOff =
    (
      Math.round(totalAmount * 100) -
      Math.round(subtotal * 100) -
      Math.round(gstAmount * 100)
    ) / 100;

  const quantities = new Map();
  const taxes = new Map();

  // =====================================================
  // PRODUCT ROWS
  // =====================================================

  const productRows = items.map((item, index) => {
    const quantity = Number(item.ordered_quantity);
    const unit = item.unit || "";

    const rate = Number(item.unit_price);
    const base = Number(item.subtotal);
    const gst = Number(item.gst_percent || 0);

    quantities.set(
      unit,
      (quantities.get(unit) || 0) + quantity
    );

    const taxKey = `${details.taxLabel || "GST"} ${gst}%`;

    taxes.set(
      taxKey,
      (taxes.get(taxKey) || 0) +
        Math.round(Number(item.gst_amount || 0) * 100)
    );

    return `
      <tr class="product-row">

        <td class="center">
          ${index + 1}
        </td>

        <td>
          ${e(item.brand)}
        </td>

        <td>
          ${e(item.sub_category || item.category)}
        </td>

        <td class="center">
          ${e(item.hsn)}
        </td>

        <td>
          ${e(item.item_code || item.sku)}
        </td>

        <td>
          ${e(item.item_description || item.product_name)}
        </td>

        <td class="right">
          ${quantity.toLocaleString("en-IN", {
            maximumFractionDigits: 3,
          })}
        </td>

        <td class="center">
          ${e(unit)}
        </td>

        <td class="right">
          ${money(rate)}
        </td>

        <td class="center">
          ${e(item.discount_percent ?? 0)}%
        </td>

        <td class="right">
          ${money(base)}
        </td>

      </tr>
    `;
  }).join("");

  // =====================================================
  // EMPTY PRODUCT ROWS
  // =====================================================

  const emptyRows = Array.from(
    {
      length: Math.max(0, 6 - items.length),
    },
    () => `
      <tr class="empty-row">
        ${"<td></td>".repeat(11)}
      </tr>
    `
  ).join("");

  const totalQuantity = Array.from(
    quantities.entries()
  ).map(([unit, quantity]) => {
    return (
      quantity.toLocaleString("en-IN", {
        maximumFractionDigits: 3,
      }) +
      " " +
      e(unit)
    );
  }).join(" / ");

  const taxRows = Array.from(taxes.entries())
    .map(([label, value]) => `
      <tr>
        <td><b>${e(label)}</b></td>
        <td class="right">${money(value / 100)}</td>
      </tr>
    `)
    .join("");

  // =====================================================
  // HTML TEMPLATE
  // =====================================================

  const html = `
  <!DOCTYPE html>

  <html>

  <head>

    <meta charset="UTF-8">

    <style>

      @page {
        size: A4 portrait;
        margin: 9mm;
      }

      * {
        box-sizing: border-box;
      }

      body {
        margin: 0;
        padding: 0;
        font-family: Arial, sans-serif;
        font-size: 10.5px;
        line-height: 1.3;
        color: #000;
      }

      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        margin-top: -1px;
      }

      td, th {
        border: 1px solid #111;
        padding: 3px;
        vertical-align: middle;
        overflow-wrap: anywhere;
        white-space: pre-line;
      }

      th {
        font-weight: bold;
      }

      .center {
        text-align: center;
      }

      .right {
        text-align: right;
      }

      .bold {
        font-weight: bold;
      }

      .header {
        position: relative;
        border: 1px solid #111;
        text-align: center;
        min-height: 130px;
      }

      .logo {
        position: absolute;
        top: 8px;
        left: 8px;
        width: 105px;
        height: 95px;
        object-fit: contain;
        background: white;
      }

      .title {
        font-size: 15px;
        font-weight: bold;
        padding: 12px;
        border-bottom: 1px solid #111;
      }

      .company {
        padding: 30px 15px 15px 115px;
      }

      .company-name {
        font-size: 12px;
        font-weight: bold;
        margin-bottom: 4px;
      }

      .address {
        min-height: 50px;
        vertical-align: top;
      }

      .shipping {
        height: 85px;
        vertical-align: top;
      }

      .products {
        font-size: 10px;
      }

      .products th {
        text-align: center;
        padding: 4px 2px;
      }

      .product-row td {
        min-height: 25px;
        vertical-align: top;
      }

      .empty-row td {
        height: 20px;
      }

      .declaration {
        text-align: center;
        font-weight: bold;
      }

      .declaration-line {
        border-bottom: 1px solid #ddd;
        padding: 4px 2px;
      }

      .signature {
        height: 95px;
        text-align: right;
        padding: 10px;
        font-weight: bold;
        vertical-align: top;
      }

      .sign-text {
        margin-top: 47px;
      }

      .tax-table {
        margin: 0;
        height: 100%;
      }

      .tax-table td {
        border: 0;
        border-bottom: 1px solid #111;
        padding: 4px;
      }

      .tax-table td + td {
        border-left: 1px solid #111;
      }

      .tax-table tr:last-child td {
        border-bottom: none;
      }

      .footer {
        break-inside: avoid;
      }

      tr {
        break-inside: avoid;
      }

      thead {
        display: table-header-group;
      }

    </style>

  </head>

  <body>

    <!-- COMPANY HEADER -->

    <div class="header">

      ${
        logo.startsWith("data:image/png;base64,")
          ? `<img class="logo" src="${e(logo)}">`
          : ""
      }

      <div class="title">
        Sales Order
      </div>

      <div class="company">

        <div class="company-name">
          ${e(branch.company_name)}
        </div>

        <div>
          <b>Registered Office:</b>
          ${e(branch.registered_office)}
        </div>

      </div>

    </div>

    <!-- CUSTOMER AND ORDER DETAILS -->

    <table>

      <colgroup>
        <col style="width:17%">
        <col style="width:46%">
        <col style="width:15%">
        <col style="width:22%">
      </colgroup>

      <tr>
        <td rowspan="2" class="bold">
          Billing From
        </td>

        <td class="bold">
          ${e(branch.company_name)}
        </td>

        <td colspan="2" class="center bold">
          CIN No. ${e(branch.cin)}
          <br>
          Email: ${e(branch.email)}
        </td>
      </tr>

      <tr>
        <td>${e(branch.address)}</td>
        <td class="bold">GSTIN</td>
        <td>${e(branch.gst_number)}</td>
      </tr>

      <tr>
        <td class="bold">Customer Code</td>
        <td>${e(client.client_code)}</td>
        <td class="bold">SO No.</td>
        <td>${e(salesOrder.so_number)}</td>
      </tr>

      <tr>
        <td class="bold">Customer Name</td>
        <td class="bold">${e(client.name)}</td>
        <td class="bold">SO Date</td>
        <td>${formatDate(salesOrder.created_at)}</td>
      </tr>

      <tr>
        <td rowspan="3" class="bold address">
          Billing To
        </td>

        <td rowspan="3" class="address">
          <b>${e(client.name)}</b>
          <br>
          ${e(salesOrder.billing_address || client.address)}
        </td>

        <td class="bold">Quotation No.</td>

        <td>
          ${e(salesOrder.quotation_no || "-")}
        </td>
      </tr>

      <tr>
        <td class="bold">Reference No.</td>
        <td>${e(salesOrder.customer_po_number)}</td>
      </tr>

      <tr>
        <td class="bold">Delivery Date</td>
        <td>${formatDate(salesOrder.expected_delivery_date)}</td>
      </tr>

      <tr>
        <td class="bold">Place of Supply</td>
        <td>${e(salesOrder.place_of_supply)}</td>

        <td class="bold">Bill To State Code</td>
        <td>${e(details.billToStateCode)}</td>
      </tr>

      <tr>
        <td rowspan="3" class="bold shipping">
          Delivery / Shipping To
        </td>

        <td rowspan="3" class="shipping">
          <b>${e(client.name)}</b>
          <br>
          ${e(salesOrder.shipping_address || client.address)}
        </td>

        <td class="bold">Ship To State Code</td>
        <td>${e(details.shipToStateCode)}</td>
      </tr>

      <tr>
        <td class="bold" style="height:50px">
          Payment Term
        </td>

        <td>${e(salesOrder.payment_terms)}</td>
      </tr>

      <tr>
        <td class="bold">Reverse Charge</td>
        <td>${e(details.reverseCharge)}</td>
      </tr>

      <tr>
        <td class="bold">Customer GSTIN</td>
        <td>${e(client.gst_number)}</td>

        <td class="bold">Other Term</td>
        <td>${e(details.otherTerm)}</td>
      </tr>

    </table>

    <!-- PRODUCT DETAILS -->

    <table class="products">

      <colgroup>
        <col style="width:5%">
        <col style="width:10%">
        <col style="width:8%">
        <col style="width:9%">
        <col style="width:10%">
        <col style="width:18%">
        <col style="width:5%">
        <col style="width:6%">
        <col style="width:9%">
        <col style="width:7%">
        <col style="width:13%">
      </colgroup>

      <thead>
        <tr>
          <th>S. No</th>
          <th>Brand</th>
          <th>Family</th>
          <th>HSN No</th>
          <th>Code</th>
          <th>Material Description</th>
          <th>Qty</th>
          <th>UOM</th>
          <th>Rate</th>
          <th>Disc.</th>
          <th>Base Value</th>
        </tr>
      </thead>

      <tbody>

        ${productRows}

        ${emptyRows}

        <tr>
          <td colspan="6" class="center bold">
            Total
          </td>

          <td colspan="2" class="center bold">
            ${totalQuantity}
          </td>

          <td colspan="2"></td>

          <td class="right bold">
            ${money(subtotal)}
          </td>
        </tr>

      </tbody>

    </table>

    <!-- TOTAL AND DECLARATION -->

    <div class="footer">

      <table>

        <colgroup>
          <col style="width:74%">
          <col style="width:26%">
        </colgroup>

        <tr>

          <td>
            <b>Remarks:</b>
            ${e(salesOrder.remarks)}
          </td>

          <td rowspan="3"
              style="padding:0;vertical-align:top">

            <table class="tax-table">

              <colgroup>
                <col style="width:58%">
                <col style="width:42%">
              </colgroup>

              <tr>
                <td><b>Total Taxable Value</b></td>
                <td class="right">${money(subtotal)}</td>
              </tr>

              ${taxRows}

              <tr>
                <td style="height:85px"></td>
                <td></td>
              </tr>

              <tr>
                <td>Round Off</td>
                <td class="right">${money(roundOff)}</td>
              </tr>

              <tr>
                <td><b>Total Order Value</b></td>
                <td class="right bold">
                  ${money(totalAmount)}
                </td>
              </tr>

            </table>

          </td>

        </tr>

        <tr>
          <td>
            <b>Total Value in words:</b>
            ${e(amountInWords(totalAmount))}
          </td>
        </tr>

        <tr>
          <td style="padding:0;vertical-align:top">

            <div class="declaration"
                 style="padding:5px">
              Declaration
            </div>

            <div class="declaration-line">
              1. This is a computer generated document.
            </div>

            <div class="declaration-line">
              2. Any dispute shall be subject to New Delhi
              jurisdiction only.
            </div>

            <div class="declaration-line">
              3. Ownership of goods shall remain with the
              seller until full payment is received.
            </div>

            <div class="declaration-line">
              4. No warranty on burnt or physical damage.
            </div>

            <div class="declaration-line">
              5. This document is a Sales Order.
              Final invoice will be issued separately.
            </div>

          </td>
        </tr>

      </table>

      <!-- SIGNATURE -->

      <table>
        <tr>
          <td class="signature">

            For ${e(branch.company_name)}

            <div class="sign-text">
              Authorised Signatory
            </div>

          </td>
        </tr>
      </table>

    </div>

  </body>

  </html>
  `;

  // =====================================================
  // PDF GENERATION
  // =====================================================

  const browser = await puppeteer.launch({
    headless: true,
    timeout: 30000,
  });

  try {
    const page = await browser.newPage();

    await page.setJavaScriptEnabled(false);

    await page.setContent(html, {
      waitUntil: "load",
    });

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });

    return Buffer.from(pdfBuffer);

  } finally {
    await browser.close();
  }
}

module.exports = generateSOPDF;
