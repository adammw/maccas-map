const FAVORITES = ["Big Mac", "Cheeseburger", "Quarter Pounder"];
const BASE_STYLE_URL = "https://tiles.openfreemap.org/styles/bright";
const STATE_ORDER = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT", "OT"];

const els = {
  itemInput: document.querySelector("#item-input"),
  suggestions: document.querySelector("#suggestions"),
  toggle: document.querySelector("#combobox-toggle"),
  favorites: document.querySelector("#favorites"),
  status: document.querySelector("#status"),
  selectedItem: document.querySelector("#selected-item"),
  pricedCount: document.querySelector("#priced-count"),
  priceMin: document.querySelector("#price-min"),
  priceMax: document.querySelector("#price-max"),
  legendScale: document.querySelector("#legend-scale"),
  legendRange: document.querySelector("#legend-range"),
  stateStats: document.querySelector("#state-stats"),
  stateStatsSummary: document.querySelector("#state-stats-summary"),
};

const state = {
  items: [],
  itemsByName: new Map(),
  coverageData: null,
  statesData: null,
  selectedItem: null,
  popup: null,
  map: null,
};

function formatPrice(cents) {
  if (cents == null) {
    return "N/A";
  }
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
  }).format(cents / 100);
}

function setStatus(text) {
  els.status.textContent = text;
}

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}: ${response.status}`);
  }
  return response.json();
}

async function loadBaseStyle() {
  const style = await loadJson(BASE_STYLE_URL);
  const rasterSources = new Set(
    Object.entries(style.sources || {})
      .filter(([, source]) => source.type === "raster")
      .map(([sourceId]) => sourceId),
  );

  for (const sourceId of rasterSources) {
    delete style.sources[sourceId];
  }

  style.layers = (style.layers || []).filter((layer) => !rasterSources.has(layer.source));
  return style;
}

function buildFavoriteChips() {
  els.favorites.innerHTML = "";
  for (const favorite of FAVORITES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "favorite-chip";
    button.textContent = favorite;
    button.addEventListener("click", () => selectItemByName(favorite));
    els.favorites.appendChild(button);
  }
}

function updateFavoriteChips() {
  const activeName = state.selectedItem?.name;
  for (const button of els.favorites.querySelectorAll("button")) {
    button.classList.toggle("is-active", button.textContent === activeName);
  }
}

function openSuggestions() {
  els.suggestions.hidden = false;
  els.itemInput.setAttribute("aria-expanded", "true");
}

function closeSuggestions() {
  els.suggestions.hidden = true;
  els.itemInput.setAttribute("aria-expanded", "false");
}

function scoreItem(item, query) {
  const name = item.name.toLowerCase();
  const idx = name.indexOf(query);
  if (idx === -1) {
    return Number.MAX_SAFE_INTEGER;
  }
  return idx + name.length / 1000;
}

function renderSuggestions(query = "") {
  const normalized = query.trim().toLowerCase();
  let filtered = state.items;
  if (normalized) {
    filtered = state.items
      .filter((item) => item.name.toLowerCase().includes(normalized))
      .sort((a, b) => scoreItem(a, normalized) - scoreItem(b, normalized));
  }

  const favorites = filtered.filter((item) => FAVORITES.includes(item.name)).slice(0, 8);
  const others = filtered.filter((item) => !FAVORITES.includes(item.name)).slice(0, 24);
  const groups = [];
  if (favorites.length) {
    groups.push({ title: "Favorites", items: favorites });
  }
  if (others.length) {
    groups.push({ title: normalized ? "Matches" : "Menu items", items: others });
  }

  els.suggestions.innerHTML = "";
  if (!groups.length) {
    const empty = document.createElement("div");
    empty.className = "suggestion-group-title";
    empty.textContent = "No matching item names";
    els.suggestions.appendChild(empty);
    openSuggestions();
    return;
  }

  groups.forEach((group) => {
    const title = document.createElement("div");
    title.className = "suggestion-group-title";
    title.textContent = group.title;
    els.suggestions.appendChild(title);

    group.items.forEach((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "suggestion";
      button.innerHTML = `<span>${item.name}</span><small>${item.storeCount} stores</small>`;
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        selectItem(item);
      });
      els.suggestions.appendChild(button);
    });
  });

  openSuggestions();
}

function updateLegend(colors, breaks) {
  els.legendScale.innerHTML = "";
  if (!breaks.length) {
    els.legendRange.textContent = "No pricing available";
    return;
  }

  const minPrice = breaks[0];
  const maxPrice = breaks[breaks.length - 1];
  els.legendRange.textContent = `${formatPrice(minPrice)} to ${formatPrice(maxPrice)}`;

  colors.forEach((color, index) => {
    const block = document.createElement("div");
    block.className = "legend-swatch";
    block.style.background = color;
    const from = breaks[index];
    const to = breaks[index + 1] ?? breaks[index];
    block.innerHTML = `${formatPrice(from)}<span>${index === colors.length - 1 ? "highest" : `to ${formatPrice(to)}`}</span>`;
    els.legendScale.appendChild(block);
  });
}

function renderStateStats(stateStats = {}) {
  els.stateStats.innerHTML = "";
  const entries = Object.entries(stateStats).sort((a, b) => {
    const idxA = STATE_ORDER.indexOf(a[0]);
    const idxB = STATE_ORDER.indexOf(b[0]);
    return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB) || a[0].localeCompare(b[0]);
  });

  if (!entries.length) {
    els.stateStatsSummary.textContent = "No per-state prices";
    const empty = document.createElement("div");
    empty.className = "state-empty";
    empty.textContent = "No state-level pricing data is available for the selected item.";
    els.stateStats.appendChild(empty);
    return;
  }

  els.stateStatsSummary.textContent = `${entries.length} regions priced`;
  for (const [code, stats] of entries) {
    const row = document.createElement("div");
    row.className = "state-row";
    row.innerHTML = `
      <div>
        <div class="state-code">${code}</div>
        <div class="legend-note">${stats.name}</div>
      </div>
      <div class="state-values">
        <div><span>Stores</span><strong>${stats.storeCount}</strong></div>
        <div><span>Min</span><strong>${formatPrice(stats.minPrice)}</strong></div>
        <div><span>Median</span><strong>${formatPrice(stats.medianPrice)}</strong></div>
        <div><span>Max</span><strong>${formatPrice(stats.maxPrice)}</strong></div>
      </div>
    `;
    els.stateStats.appendChild(row);
  }
}

function quantileBreaks(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) {
    return [];
  }

  const fractions = [0, 0.2, 0.4, 0.6, 0.8, 1];
  return fractions.map((fraction) => {
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction));
    return sorted[idx];
  });
}

function choroplethExpression(breaks, colors) {
  return [
    "case",
    ["==", ["get", "price_cents"], null],
    "#b9b2aa",
    [
      "step",
      ["get", "price_cents"],
      colors[0],
      breaks[1] ?? breaks[0],
      colors[1],
      breaks[2] ?? breaks[1] ?? breaks[0],
      colors[2],
      breaks[3] ?? breaks[2] ?? breaks[0],
      colors[3],
      breaks[4] ?? breaks[3] ?? breaks[0],
      colors[4],
    ],
  ];
}

function cloneCoverageWithPrices(priceMap) {
  return {
    type: "FeatureCollection",
    features: state.coverageData.features.map((feature) => ({
      ...feature,
      properties: {
        ...feature.properties,
        price_cents: priceMap[feature.properties.store_no] ?? null,
      },
    })),
  };
}

async function applySelectedItemToMap() {
  if (!state.selectedItem) {
    return;
  }

  setStatus(`Loading ${state.selectedItem.name} pricing…`);
  const payload = await loadJson(`./data/prices/${state.selectedItem.slug}.json`);
  const priceMap = payload.prices;
  const values = Object.values(priceMap).filter((value) => typeof value === "number");
  const breaks = quantileBreaks(values);
  const colors = ["#ffd98b", "#f6b957", "#ef8b34", "#d64e23", "#8f1d14"];
  const coverage = cloneCoverageWithPrices(priceMap);

  state.map.getSource("coverage").setData(coverage);
  state.map.setPaintProperty("coverage-fill", "fill-color", choroplethExpression(breaks, colors));
  updateLegend(colors, breaks);
  renderStateStats(payload.stateStats || {});

  els.selectedItem.textContent = state.selectedItem.name;
  els.pricedCount.textContent = `${values.length}`;
  els.priceMin.textContent = values.length ? formatPrice(Math.min(...values)) : "N/A";
  els.priceMax.textContent = values.length ? formatPrice(Math.max(...values)) : "N/A";
  updateFavoriteChips();
  setStatus(`Showing ${state.selectedItem.name} pickup prices across ${values.length} stores.`);
}

function selectItem(item) {
  state.selectedItem = item;
  els.itemInput.value = item.name;
  closeSuggestions();
  applySelectedItemToMap().catch((error) => {
    console.error(error);
    setStatus(error.message);
  });
}

function selectItemByName(name) {
  const match = state.itemsByName.get(name.trim().toLowerCase());
  if (!match) {
    setStatus(`No cached item matched “${name}”.`);
    return;
  }
  selectItem(match);
}

function attachMapInteractions() {
  state.popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });

  state.map.on("mousemove", "coverage-fill", (event) => {
    const feature = event.features?.[0];
    if (!feature) {
      return;
    }
    const price = feature.properties.price_cents ? formatPrice(Number(feature.properties.price_cents)) : "N/A";
    state.popup
      .setLngLat(event.lngLat)
      .setHTML(`<div class="popup"><h3>${feature.properties.name}</h3><p>Store ${feature.properties.store_no}</p><p>${state.selectedItem?.name ?? "Item"}: ${price}</p></div>`)
      .addTo(state.map);
  });

  state.map.on("mouseleave", "coverage-fill", () => {
    state.popup.remove();
  });
}

async function initMap() {
  const [metadata, items, coverageData, boundaryData, statesData, baseStyle] = await Promise.all([
    loadJson("./data/metadata.json"),
    loadJson("./data/items.json"),
    loadJson("./data/coverage.geojson"),
    loadJson("./data/boundary.geojson"),
    loadJson("./data/states.geojson"),
    loadBaseStyle(),
  ]);

  state.items = items;
  state.items.forEach((item) => {
    state.itemsByName.set(item.name.toLowerCase(), item);
  });
  state.coverageData = coverageData;
  state.statesData = statesData;

  buildFavoriteChips();

  state.map = new maplibregl.Map({
    container: "map",
    style: baseStyle,
    center: [133.7751, -25.2744],
    zoom: 3.1,
    attributionControl: true,
  });
  window.__priceMap = state.map;

  state.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

  state.map.on("load", () => {
    state.map.addSource("boundary", { type: "geojson", data: boundaryData });
    state.map.addSource("states", { type: "geojson", data: statesData });
    state.map.addSource("coverage", { type: "geojson", data: coverageData });

    state.map.addLayer({
      id: "coverage-fill",
      type: "fill",
      source: "coverage",
      paint: { "fill-color": "#b9b2aa", "fill-opacity": 0.72 },
    });
    state.map.addLayer({
      id: "coverage-outline",
      type: "line",
      source: "coverage",
      paint: { "line-color": "rgba(255,255,255,0.32)", "line-width": 0.45 },
    });
    state.map.addLayer({
      id: "state-borders",
      type: "line",
      source: "states",
      paint: { "line-color": "rgba(53, 37, 27, 0.75)", "line-width": 1.2 },
    });
    state.map.addLayer({
      id: "boundary-outline",
      type: "line",
      source: "boundary",
      paint: { "line-color": "#2d2017", "line-width": 1.8 },
    });

    const bounds = new maplibregl.LngLatBounds();
    coverageData.features.forEach((feature) => {
      const coords = feature.geometry.type === "Polygon"
        ? feature.geometry.coordinates.flat(1)
        : feature.geometry.coordinates.flat(2);
      coords.forEach((coord) => bounds.extend(coord));
    });
    if (!bounds.isEmpty()) {
      state.map.fitBounds(bounds, { padding: 42, duration: 0 });
    }

    attachMapInteractions();
    const defaultItem = state.itemsByName.get("big mac") || state.items[0];
    if (!defaultItem) {
      setStatus("No cached items are available. Run the data builder first.");
      return;
    }
    els.itemInput.placeholder = `Search ${metadata.itemCount} cached items`;
    selectItem(defaultItem);
  });
}

els.itemInput.addEventListener("focus", () => renderSuggestions(els.itemInput.value));
els.itemInput.addEventListener("input", () => renderSuggestions(els.itemInput.value));
els.itemInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    selectItemByName(els.itemInput.value);
  }
  if (event.key === "Escape") {
    closeSuggestions();
  }
});

els.toggle.addEventListener("click", () => {
  if (els.suggestions.hidden) {
    renderSuggestions(els.itemInput.value);
  } else {
    closeSuggestions();
  }
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".combobox")) {
    closeSuggestions();
  }
});

initMap().catch((error) => {
  console.error(error);
  setStatus(error.message);
});