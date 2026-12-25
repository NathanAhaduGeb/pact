const { withPodfileProperties } = require("expo/config-plugins");

// Stripe's Swift Package Manager integration requires dynamic frameworks.
module.exports = function withStripeFrameworks(config) {
  return withPodfileProperties(config, (config) => {
    config.modResults["ios.useFrameworks"] = "dynamic";
    return config;
  });
};
