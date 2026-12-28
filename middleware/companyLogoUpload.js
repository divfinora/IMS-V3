const multer = require("multer");
const cloudinary = require("../config/cloudanry");

// =====================================================
// MEMORY STORAGE
// =====================================================

const storage = multer.memoryStorage();

// =====================================================
// MULTER CONFIGURATION
// =====================================================

const upload = multer({

  storage,

  limits: {
    fileSize: 2 * 1024 * 1024,
    files: 1,
    fields: 25,
  },

  fileFilter: (req, file, cb) => {

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
    ];

    if (!allowedTypes.includes(file.mimetype)) {

      return cb(
        new Error(
          "Only JPG, PNG and WEBP images are allowed"
        )
      );

    }

    cb(null, true);

  },

});

// =====================================================
// COMPANY LOGO MIDDLEWARE
// =====================================================

const companyLogoUpload = (req, res, next) => {

  upload.single("logo")(req, res, (error) => {

    if (error) {

      if (error.code === "LIMIT_FILE_SIZE") {

        return res.status(400).json({
          success: false,
          message: "Logo size cannot exceed 2MB",
        });

      }

      return res.status(400).json({
        success: false,
        message: error.message,
      });

    }

    next();

  });

};

// =====================================================
// UPLOAD LOGO TO CLOUDINARY
// =====================================================

const uploadLogoToCloudinary = (buffer) => {

  return new Promise((resolve, reject) => {

    const stream = cloudinary.uploader.upload_stream(

      {

        folder: "IMS-V3/Company-Logos",

        resource_type: "image",

        allowed_formats: [
          "jpg",
          "jpeg",
          "png",
          "webp",
        ],

        transformation: [
          {
            width: 600,
            height: 600,
            crop: "limit",
          },
        ],

      },

      (error, result) => {

        if (error) {
          return reject(error);
        }

        resolve(result);

      }

    );

    stream.on("error", reject);

    stream.end(buffer);

  });

};

// =====================================================
// DELETE LOGO FROM CLOUDINARY
// =====================================================

const deleteCompanyLogo = async (publicId) => {

  if (!publicId) return;

  return cloudinary.uploader.destroy(publicId);

};

// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  companyLogoUpload,
  uploadLogoToCloudinary,
  deleteCompanyLogo,
};