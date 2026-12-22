// Grouped by the job the manager is doing, not by alphabet. IDs are the ones
// App.jsx routes on, so navigation behaviour is unchanged.
export const NAV_SECTIONS = [
  {
    label: 'Overview',
    items: [{ id: 'dashboard', label: 'Dashboard', icon: 'layout' }]
  },
  {
    label: 'Merchandising',
    items: [
      { id: 'catalog', label: 'Product Catalog', icon: 'tag' },
      { id: 'inventory', label: 'Inventory', icon: 'box' },
      { id: 'suppliers', label: 'Suppliers', icon: 'truck' }
    ]
  },
  {
    label: 'Commerce',
    items: [
      { id: 'sales', label: 'Sales & Transactions', icon: 'receipt' },
      { id: 'customers', label: 'Customers', icon: 'users' }
    ]
  },
  {
    label: 'Insights',
    items: [
      { id: 'reports', label: 'Reports', icon: 'chart' },
      { id: 'olap', label: 'OLAP Cube', icon: 'cube' }
    ]
  }
];

export const NAV_LABELS = NAV_SECTIONS.reduce((labels, section) => {
  section.items.forEach((item) => {
    labels[item.id] = item.label;
  });
  return labels;
}, {});
