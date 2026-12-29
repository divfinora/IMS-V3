const multer = require("multer");

const allowedMimeTypes = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 1,
    fieldSize: 1024 * 1024,
    parts: 5,
  },

  fileFilter: (req, file, cb) => {
    if (
      !allowedMimeTypes.includes(
        file.mimetype
      )
    ) {
      return cb(
        new Error(
          "Only PDF, JPG and PNG invoices are allowed"
        )
      );
    }

    cb(null, true);
  },
});

const grnUpload = (req, res, next) => {
  upload.single("invoice")(
    req,
    res,
    (error) => {
      if (error) {
        return res.status(
          error.code === "LIMIT_FILE_SIZE"
            ? 413
            : 400
        ).json({
          success: false,

          message:
            error.code === "LIMIT_FILE_SIZE"
              ? "Invoice file cannot exceed 5 MB"
              : error.message,
        });
      }

      if (!req.file || !req.file.size) {
        return res.status(400).json({
          success: false,
          message: "Invoice upload is required",
        });
      }

      // BASIC FILE SIGNATURE VALIDATION

      const buffer = req.file.buffer;

      const isPDF =
        buffer.subarray(0, 5).toString() ===
        "%PDF-";

      const isJPEG =
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff;

      const isPNG =
        buffer.subarray(0, 8).equals(
          Buffer.from([
            0x89, 0x50, 0x4e, 0x47,
            0x0d, 0x0a, 0x1a, 0x0a,
          ])
        );

      const validFile =
        (
          req.file.mimetype === "application/pdf" &&
          isPDF
        ) ||
        (
          req.file.mimetype === "image/jpeg" &&
          isJPEG
        ) ||
        (
          req.file.mimetype === "image/png" &&
          isPNG
        );

      if (!validFile) {
        return res.status(400).json({
          success: false,
          message: "Invalid invoice file",
        });
      }

      next();
    }
  );
};

module.exports = grnUpload;