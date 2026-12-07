export async function requestLight(command) {
  const options = command === undefined ? {} : {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  };
  const response = await fetch('/light', options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
