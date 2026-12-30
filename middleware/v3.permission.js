const allowedPermissions = [
  "sales",
  "purchase",
  "inventory",

];

const checkPermission = (permission) => {

  if (!allowedPermissions.includes(permission)) {
    throw new Error("Invalid permission configuration");
  }

  return (req, res, next) => {
    const user = req.user;

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: "Account is inactive",
      });
    }

    if (user.role !== "employee") {
      return res.status(403).json({
        success: false,
        message: "Employee access required",
      });
    }

    if (!user.branch_id || !user.company_id) {
      return res.status(403).json({
        success: false,
        message: "No company or store assigned",
      });
    }

    if (user.permissions?.[permission] !== true) {
      return res.status(403).json({
        success: false,
        message: `You do not have ${permission} permission`,
      });
    }

    next();
  };
};

module.exports = checkPermission;
