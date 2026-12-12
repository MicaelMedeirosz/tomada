import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@napi-rs/canvas", "@huggingface/transformers"],
};

export default config;
