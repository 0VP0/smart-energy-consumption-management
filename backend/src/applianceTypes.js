// Appliance types understood by the power reading device API.
module.exports = [
  { type: 'ac', label: 'Air Conditioner', defaultPower: 1500 },
  { type: 'fridge', label: 'Refrigerator', defaultPower: 150 },
  { type: 'tv', label: 'Television', defaultPower: 110 },
  { type: 'washer', label: 'Washing Machine', defaultPower: 500 },
  { type: 'water_heater', label: 'Water Heater', defaultPower: 2000 },
  { type: 'lighting', label: 'Lighting', defaultPower: 120 },
  { type: 'computer', label: 'Computer', defaultPower: 250 },
  { type: 'kitchen', label: 'Kitchen Appliance', defaultPower: 1200 },
  { type: 'heater', label: 'Space Heater', defaultPower: 1800 },
  { type: 'server', label: 'Server / IT Equipment', defaultPower: 3000 },
  { type: 'ev_charger', label: 'EV Charger', defaultPower: 7200 },
  { type: 'other', label: 'Other', defaultPower: 300 },
];
