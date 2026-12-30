const input = document.querySelector('input');
async function signIn(token) {
  const response = await fetch('/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
  if (response.ok) location.replace('/');
  else document.querySelector('#error').textContent = (await response.json()).error;
}
document.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault();
  signIn(input.value.trim());
});
// The code travels after the # so that it is never sent in an address or kept in history.
const code = location.hash.slice(1);
if (code) {
  history.replaceState(null, '', location.pathname);
  signIn(code);
}
