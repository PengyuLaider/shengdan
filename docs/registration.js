// A publisher can set its public Entra application ID here for both clients.
export const defaultClientId = "";
export function validClientId(value) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  );
}
