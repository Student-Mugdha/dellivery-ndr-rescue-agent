function requireEvalHooks(_req, res, next) {
  if (process.env.ENABLE_EVAL_HOOKS === "true") {
    return next();
  }
  return res.status(404).json({ error: "Not found." });
}

module.exports = { requireEvalHooks };
