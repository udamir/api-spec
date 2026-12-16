export default (input) => {
  if (input["x-explode"] === true) throw new Error("exploded")
  return []
}
