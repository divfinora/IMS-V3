const PDFDocument = require("pdfkit");

const fs = require("node:fs");

const path = require("node:path");

const { money } = require("./salesVoucher");


// =====================================================
// AMOUNT IN WORDS
// =====================================================

function amountInWords(value) {

  const ones = [

    "Zero", "One", "Two", "Three", "Four",

    "Five", "Six", "Seven", "Eight", "Nine",

    "Ten", "Eleven", "Twelve", "Thirteen",

    "Fourteen", "Fifteen", "Sixteen",

    "Seventeen", "Eighteen", "Nineteen",

  ];

  const tens = [

    "", "", "Twenty", "Thirty", "Forty",

    "Fifty", "Sixty", "Seventy",

    "Eighty", "Ninety",

  ];

  function convert(n) {

    if (n < 20) return ones[n];

    if (n < 100) {

      return tens[Math.floor(n / 10)] +

        (n % 10
          ? " " + ones[n % 10]
          : "");

    }

    if (n < 1000) {

      return ones[Math.floor(n / 100)] +

        " Hundred" +

        (n % 100
          ? " " + convert(n % 100)
          : "");

    }

    const units = [

      [10000000, "Crore"],

      [100000, "Lakh"],

      [1000, "Thousand"],

    ];

    for (const [unit, label] of units) {

      if (n >= unit) {

        return convert(Math.floor(n / unit)) +

          " " + label +

          (n % unit
            ? " " + convert(n % unit)
            : "");

      }

    }

  }

  const paise = money(value);

  const whole = Number(paise / 100n);

  const fraction = Number(paise % 100n);

  return "Rupees " +

    convert(whole) +

    (fraction
      ? " and " + convert(fraction) + " Paise"
      : "") +

    " Only";

}


// =====================================================
// GENERATE PDF
// =====================================================

module.exports = function generateVoucherPDF(

  voucher,

  res,

  download = false

) {

  const doc = new PDFDocument({

    size: "A4",

    margin: 0,

  });

  res.setHeader(

    "Content-Type",

    "application/pdf"

  );

  res.setHeader(

    "Content-Disposition",

    `${download ? "attachment" : "inline"}; ` +
    `filename="${voucher.voucher_no}.pdf"`

  );

  doc.on("error", () => res.destroy());

  doc.pipe(res);

  const company =
    voucher.print_snapshot?.company || {};

  const customer =
    voucher.print_snapshot?.customer || {};

  const store =
    voucher.print_snapshot?.store || {};

  const left = 30;

  const width = 535;

  let y = 35;


  function formatAmount(value) {

    return Number(value).toLocaleString(

      "en-IN",

      {

        minimumFractionDigits: 2,

        maximumFractionDigits: 2,

      }

    );

  }


  function formatDate(value) {

    if (!value) return "";

    return String(value)
      .slice(0, 10)
      .split("-")
      .reverse()
      .join("/");

  }


  function row(cells, minHeight = 24) {

    let x = left;

    let height = minHeight;

    for (const cell of cells) {

      doc.font(
        cell.bold
          ? "Helvetica-Bold"
          : "Helvetica"
      ).fontSize(cell.size || 9);

      height = Math.max(

        height,

        doc.heightOfString(

          String(cell.value ?? ""),

          { width: cell.width - 10 }

        ) + 12

      );

    }

    if (y + height > 805) {

      doc.addPage();

      y = 35;

    }

    for (const cell of cells) {

      doc.rect(
        x,
        y,
        cell.width,
        height
      ).lineWidth(0.6).stroke();

      doc.font(

        cell.bold
          ? "Helvetica-Bold"
          : "Helvetica"

      ).fontSize(cell.size || 9);

      doc.text(

        String(cell.value ?? ""),

        x + 5,

        y + 6,

        {

          width: cell.width - 10,

          align: cell.align || "left",

        }

      );

      x += cell.width;

    }

    y += height;

  }


  function field(label, value) {

    row([

      {
        width: 135,
        value: label,
        bold: true,
      },

      {
        width: 400,
        value: value || "",
      },

    ]);

  }


  function heading(value) {

    row([

      {
        width,
        value,
        bold: true,
        align: "center",
        size: 10,
      },

    ]);

  }


  // COMPANY HEADER

  const logoPath = path.join(

    __dirname,

    "logos",

    `${voucher.company_id}.png`

  );

  if (fs.existsSync(logoPath)) {

    doc.image(

      logoPath,

      left + 10,

      y + 5,

      { fit: [80, 50] }

    );

  }

  doc.rect(left, y, width, 65).stroke();

  doc.font("Helvetica-Bold")
    .fontSize(12)
    .text(

      company.name || "",

      left + 95,

      y + 10,

      {
        width: 430,
        align: "center",
      }

    );

  doc.font("Helvetica")
    .fontSize(8)
    .text(

      company.address || "",

      left + 95,

      y + 32,

      {
        width: 430,
        align: "center",
        height: 30,
      }

    );

  y += 65;

  field("CIN No.", company.cin);

  field("GSTIN", company.gstin);

  heading("Incoming Payment Voucher");


  row([

    {
      width: 100,
      value: "Voucher No.",
      bold: true,
    },

    {
      width: 210,
      value: voucher.voucher_no,
    },

    {
      width: 70,
      value: "Date",
      bold: true,
    },

    {
      width: 155,
      value: formatDate(voucher.voucher_date),
    },

  ]);


  field("Received From", customer.name);

  field("Address", customer.address);

  field("GSTIN", customer.gstin);

  field("Customer Code", customer.code);

  field("Store", store.name);

  field(

    "Payment Amount",

    formatAmount(voucher.payment_amount)

  );


  heading("Details");


  row([

    {
      width: 40,
      value: "S.No",
      bold: true,
    },

    {
      width: 135,
      value: "Invoice No.",
      bold: true,
    },

    {
      width: 100,
      value: "Invoice Date",
      bold: true,
    },

    {
      width: 130,
      value: "Invoice Amount",
      bold: true,
    },

    {
      width: 130,
      value: "Payment Amount",
      bold: true,
    },

  ]);


  row([

    {
      width: 40,
      value: "1",
    },

    {
      width: 135,
      value: voucher.invoice_no,
    },

    {
      width: 100,
      value: formatDate(voucher.invoice_date),
    },

    {
      width: 130,
      value: formatAmount(voucher.invoice_amount),
      align: "right",
    },

    {
      width: 130,
      value: formatAmount(voucher.payment_amount),
      align: "right",
    },

  ]);


  row([

    {
      width: 405,
      value: "Total",
      bold: true,
      align: "right",
    },

    {
      width: 130,
      value: formatAmount(voucher.payment_amount),
      bold: true,
      align: "right",
    },

  ]);


  field(

    "Amount in Words",

    amountInWords(voucher.payment_amount)

  );


  heading("Payment Details");


  field("Payment Mode", voucher.payment_mode);

  field("Through Bank", voucher.bank_name);

  field(

    "Bank Account Number",

    voucher.account_last4
      ? `XXXX${voucher.account_last4}`
      : ""

  );

  field("Cheque No.", voucher.cheque_no);

  field("Cheque Date", formatDate(voucher.cheque_date));

  field("Reference No.", voucher.transaction_reference);

  field("Narration", voucher.narration);


  row([

    {
      width: 175,
      value: "Prepared By",
      align: "center",
      bold: true,
    },

    {
      width: 175,
      value: "Checked By",
      align: "center",
      bold: true,
    },

    {
      width: 185,
      value: "Authorised Signatory",
      align: "center",
      bold: true,
    },

  ], 55);


  row([

    {
      width: 135,
      value: "Receiver Signature",
      bold: true,
    },

    {
      width: 400,
      value: "",
    },

  ], 45);


  doc.end();

};
