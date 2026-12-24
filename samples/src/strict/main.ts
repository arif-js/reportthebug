// A page with a strict content security policy and Trusted Types. Capture must still see its
// requests and console lines.
document.getElementById('ping')!.addEventListener('click', async () => {
  const res = await fetch('/api/ping');
  console.error(`strict page error after ping ${res.status}`);
  document.getElementById('out')!.textContent = 'pinged';
});
