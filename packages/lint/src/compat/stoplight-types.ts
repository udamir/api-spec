// The `@stoplight/types` facade: the enums custom functions use at run time (the package's other exports are types).

export const DiagnosticSeverity = Object.freeze({
  Error: 0,
  Warning: 1,
  Information: 2,
  Hint: 3,
  0: "Error",
  1: "Warning",
  2: "Information",
  3: "Hint",
})

export const HttpParamStyles = Object.freeze({
  Unspecified: "unspecified",
  Simple: "simple",
  Matrix: "matrix",
  Label: "label",
  Form: "form",
  CommaDelimited: "commaDelimited",
  SpaceDelimited: "spaceDelimited",
  PipeDelimited: "pipeDelimited",
  DeepObject: "deepObject",
  TabDelimited: "tabDelimited",
})

export const HttpOperationSecurityDeclarationTypes = Object.freeze({
  None: "none",
  Declared: "declared",
  InheritedFromService: "inheritedFromService",
})

export const NodeType = Object.freeze({
  Article: "article",
  HttpService: "http_service",
  HttpServer: "http_server",
  HttpOperation: "http_operation",
  HttpCallback: "http_callback",
  HttpWebhook: "http_webhook",
  Model: "model",
  Generic: "generic",
  Unknown: "unknown",
  TableOfContents: "table_of_contents",
  SpectralRuleset: "spectral_ruleset",
  Styleguide: "styleguide",
  Image: "image",
  StoplightResolutions: "stoplight_resolutions",
  StoplightOverride: "stoplight_override",
})

export const NodeFormat = Object.freeze({
  Json: "json",
  Markdown: "markdown",
  Yaml: "yaml",
  Javascript: "javascript",
  Apng: "apng",
  Avif: "avif",
  Bmp: "bmp",
  Gif: "gif",
  Jpeg: "jpeg",
  Png: "png",
  Svg: "svg",
  Webp: "webp",
})

/** The members of `@stoplight/types` the facade provides. */
export const stoplightTypes = {
  DiagnosticSeverity,
  HttpParamStyles,
  HttpOperationSecurityDeclarationTypes,
  NodeType,
  NodeFormat,
}
