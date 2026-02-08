# inference-gateway -- DEPRECATED

This standalone service has been deprecated. Inference is now a module inside the
`@worldbox/global-services` package and runs as part of `city-api`.

See `packages/global-services/` for the new modular implementation.

All inference requests are now handled via:
  `POST /v1/global-services/inference`
routed through the global services registry in city-api.
