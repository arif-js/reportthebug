// Seeded bug: "Show details" inserts a banner above the content (the page jumps) and a
// table with a fixed 1600px width, so the page scrolls sideways on normal screens.

document.getElementById('details')!.addEventListener('click', () => {
  const banner = document.createElement('div');
  banner.className = 'banner';
  banner.textContent = 'Your profile is 80% complete. Add a phone number to finish.';
  document.querySelector('main')!.prepend(banner);

  const table = document.createElement('table');
  table.id = 'details-table';
  table.style.width = '1600px';
  const row = table.insertRow();
  for (const label of ['Member since 2021', 'Plan: Pro', 'Seats: 4', 'Region: EU', 'Invoices: 12']) row.insertCell().textContent = label;
  document.getElementById('more')!.append(table);
});
