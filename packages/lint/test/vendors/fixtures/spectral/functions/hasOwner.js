export default (input) => (input["x-owner"] === undefined ? [{ message: "info has no x-owner" }] : [])
