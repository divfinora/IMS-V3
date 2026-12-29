const { randomUUID } = require("crypto");

const generateGRNNumber = () => {
  const year = new Date().getFullYear();

  const uniqueCode =
    randomUUID().toUpperCase();

  return `GRN-${year}-${uniqueCode}`;
};

module.exports = generateGRNNumber;