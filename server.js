require("dotenv").config();
require("./instrument");

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const Sentry = require("@sentry/node");

const app = express();

const { initDB } = require("./model/SQL_Model");
const { connectRedis } = require("./config/redis");


// =====================================================
// CORS POLICY
// =====================================================

const corsOptions = {
  origin: [
    "http://localhost:3000",
    "http://localhost:5173",
    "https://inventorysystem-opal.vercel.app",
  ],

  methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],

  allowedHeaders: ["Content-Type", "Authorization"],

  credentials: true,
};


// =====================================================
// MIDDLEWARES
// =====================================================

app.use(cors(corsOptions));

app.use(express.json());

app.use(express.urlencoded({ extended: true }));


// =====================================================
// SENTRY TEST ROUTE
// =====================================================

app.get("/debug-sentry", (req, res) => {
  throw new Error("Sentry test error 🚀");
});


// =====================================================
// EXISTING API ROUTES
// =====================================================

app.use("/api", require("./routes/authroutes"));

app.use("/api/request", require("./routes/requests"));

app.use("/api/stock", require("./routes/stock"));

app.use("/api/dashboard", require("./routes/dashboard"));

app.use("/api/profile", require("./routes/userRoutes"));


// =====================================================
// ✅ V3 SALES MANAGEMENT — REGISTER FIRST
// =====================================================

app.use(
  "/sql/v3/sales",
  require("./routes/sql/V3SALES.js")
);


// =====================================================
// ✅ V3 AUTH, SUPER ADMIN, COMPANY, STORE & EMPLOYEE
// =====================================================

app.use(
  "/sql/v3",
  require("./routes/sql/V3ROUTE.js")
);


// =====================================================
// EXISTING SQL BASE ROUTES
// =====================================================

app.use("/sql", require("./routes/sql/sqlauth"));

app.use("/sqlstock", require("./routes/sql/stock.sql"));

app.use("/hrrole", require("./routes/sql/sqlhr.route"));

app.use("/sqlbranch", require("./routes/sql/sql.admin"));

app.use(
  "/stock-manager",
  require("./routes/sql/stock.manager")
);

app.use("/ladger", require("./routes/sql/ladgerroute"));

app.use("/sales", require("./routes/sql/sales"));

app.use("/combine", require("./routes/sql/combineroute"));

app.use(
  "/system-setting",
  require("./routes/sql/systemSettingRoutes")
);

app.use("/getcsv", require("./routes/sql/csv"));

app.use("/profile", require("./routes/sql/profile"));

app.use("/excel", require("./routes/sql/importRoutes"));

app.use("/batch", require("./routes/sql/batch.routes"));


// =====================================================
// SENTRY ERROR HANDLER
// =====================================================

Sentry.setupExpressErrorHandler(app);


// =====================================================
// CUSTOM ERROR HANDLING
// =====================================================

app.use((err, req, res, next) => {

  console.error("Error Stack:", err.stack);

  res.status(500).json({
    success: false,
    message: "Something went wrong!",
    error: err.message,
  });

});


// =====================================================
// UNHANDLED REJECTION
// =====================================================

process.on("unhandledRejection", (reason) => {

  console.error("Unhandled Rejection:", reason);

  Sentry.captureException(reason);

});


// =====================================================
// UNCAUGHT EXCEPTION
// =====================================================

process.on("uncaughtException", (error) => {

  console.error("Uncaught Exception:", error);

  Sentry.captureException(error);

});


// =====================================================
// START SERVER
// =====================================================

async function startServer() {

  try {

    // MongoDB Connection

    // await mongoose.connect(process.env.MONGO_URL);
    // console.log("✅ MongoDB connected");


    // PostgreSQL / Sequelize Initialization

    await initDB();

    console.log("✅ SQL DB initialized");


    // Redis Connection

    // await connectRedis();
    // console.log("✅ Redis connected");


    // Start Server

    const PORT = process.env.PORT || 8000;

    app.listen(PORT, () => {

      console.log(`🚀 Server running on port ${PORT}`);

    });

  } catch (error) {

    console.error("❌ Server startup failed:", error);

    Sentry.captureException(error);

    process.exit(1);

  }

}

startServer();