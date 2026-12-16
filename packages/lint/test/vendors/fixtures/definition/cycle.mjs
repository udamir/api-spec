const options = { values: ["a"] }
options.self = options
function own() {
  return []
}
export default {
  rules: { "cycle-rule": { given: "$.info", then: { field: "title", function: own, functionOptions: options } } },
}
