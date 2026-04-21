const SAUNA_POWER_KW = 6;
const VAT_MULTIPLIER = 1.25;
const SUPPORT_THRESHOLD_EX_VAT = 0.77;
const SUPPORT_SHARE = 0.9;
const SUBSIDY_CAP_KWH = 5000;
const NORGESPRIS_EX_VAT = 0.4;
const ELVIA = {
  energyDayInclVat: 0.364,
  energyNightInclVat: 0.264,
  steps: [
    { level: 1, min: 0, max: 2, monthly: 125 },
    { level: 2, min: 2, max: 5, monthly: 190 },
    { level: 3, min: 5, max: 10, monthly: 300 },
    { level: 4, min: 10, max: 15, monthly: 410 },
    { level: 5, min: 15, max: 20, monthly: 520 },
  ],
};

const elements = {
  loadingOverlay: document.querySelector("#loading-overlay"),
  currentHourPrice: document.querySelector("#current-hour-price"),
  currentHourRange: document.querySelector("#current-hour-range"),
  dailyAveragePrice: document.querySelector("#daily-average-price"),
  dateInput: document.querySelector("#date-input"),
  startTimeInput: document.querySelector("#start-time-input"),
  warmupMinutesInput: document.querySelector("#warmup-minutes-input"),
  warmupMinutesValue: document.querySelector("#warmup-minutes-value"),
  sessionMinutesInput: document.querySelector("#session-minutes-input"),
  sessionMinutesValue: document.querySelector("#session-minutes-value"),
  usageLoadInput: document.querySelector("#usage-load-input"),
  usageLoadValue: document.querySelector("#usage-load-value"),
  monthlyUsageInput: document.querySelector("#monthly-usage-input"),
  existingPeakInput: document.querySelector("#existing-peak-input"),
  scenarioCards: document.querySelector("#scenario-cards"),
  monthlyMonthInput: document.querySelector("#monthly-month-input"),
  sessionsPerMonthInput: document.querySelector("#sessions-per-month-input"),
  monthlyTimingInput: document.querySelector("#monthly-timing-input"),
  monthlyScenarioCards: document.querySelector("#monthly-scenario-cards"),
  monthlySaunaUsage: document.querySelector("#monthly-sauna-usage"),
  monthlyTotalUsage: document.querySelector("#monthly-total-usage"),
  monthlyPriceBasis: document.querySelector("#monthly-price-basis"),
  energyUsed: document.querySelector("#energy-used"),
  stepImpact: document.querySelector("#step-impact"),
  sessionSummary: document.querySelector("#session-summary"),
  hourlyChart: document.querySelector("#hourly-chart"),
  historyStrip: document.querySelector("#history-strip"),
  hourlyTable: document.querySelector("#hourly-table"),
};

const state = {
  today: toIsoDate(new Date()),
  selectedDate: null,
  selectedDayPrices: [],
  history: [],
  priceCache: new Map(),
  monthlyProfileCache: new Map(),
  selectedMonth: null,
  loadingCount: 0,
};

function init() {
  fillTimeOptions();
  fillMonthOptions();
  setDefaultDate();
  setDefaultMonth();
  bindEvents();
  refreshRangeLabels();
  loadData().catch(showErrorState);
}

function bindEvents() {
  elements.dateInput.addEventListener("change", async () => {
    state.selectedDate = elements.dateInput.value;
    await runWithLoading(async () => {
      await loadDayAndHistory();
      render();
    });
  });

  elements.monthlyMonthInput.addEventListener("change", async () => {
    state.selectedMonth = elements.monthlyMonthInput.value;
    await runWithLoading(async () => {
      await loadMonthlyProfiles(state.selectedMonth);
      render();
    });
  });

  [
    elements.startTimeInput,
    elements.warmupMinutesInput,
    elements.sessionMinutesInput,
    elements.usageLoadInput,
    elements.monthlyUsageInput,
    elements.existingPeakInput,
    elements.sessionsPerMonthInput,
    elements.monthlyTimingInput,
  ].forEach((input) => {
    input.addEventListener("input", () => {
      refreshRangeLabels();
      render();
    });
  });

  document.querySelectorAll(".preset-button").forEach((button) => {
    button.addEventListener("click", () => {
      elements.warmupMinutesInput.value = button.dataset.warmup;
      elements.sessionMinutesInput.value = button.dataset.session;
      elements.usageLoadInput.value = button.dataset.load;
      refreshRangeLabels();
      render();
    });
  });
}

async function loadData() {
  await runWithLoading(async () => {
    await loadDayAndHistory();
    await loadMonthlyProfiles(state.selectedMonth);
    render();
  });
}

async function loadDayAndHistory() {
  const date = elements.dateInput.value;
  state.selectedDate = date;
  const nextDate = shiftIsoDate(date, 1);
  const [dayPrices, nextDayPrices, history] = await Promise.all([
    fetchPrices(date),
    fetchPrices(nextDate).catch(() => []),
    fetchHistory(date, 14),
  ]);
  state.selectedDayPrices = dayPrices;
  state.history = history;
  state.priceCache.set(date, dayPrices);
  state.priceCache.set(nextDate, nextDayPrices);
}

async function fetchHistory(endDateIso, days) {
  const items = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    const date = new Date(`${endDateIso}T12:00:00`);
    date.setDate(date.getDate() - index);
    const isoDate = toIsoDate(date);
    try {
      const prices = await fetchPrices(isoDate);
      if (prices.length > 0) {
        items.push({
          date: isoDate,
          average: average(prices.map((item) => item.NOK_per_kWh)),
        });
      }
    } catch (error) {
      // Ignore missing historic days from the API.
    }
  }
  return items;
}

async function fetchPrices(isoDate) {
  if (state.priceCache.has(isoDate)) {
    return state.priceCache.get(isoDate);
  }
  const date = new Date(`${isoDate}T12:00:00`);
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  const url = `https://www.hvakosterstrommen.no/api/v1/prices/${year}/${month}-${day}_NO1.json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Kunne ikke hente priser for ${isoDate}`);
  }
  const data = await response.json();
  state.priceCache.set(isoDate, data);
  return data;
}

async function loadMonthlyProfiles(monthValue) {
  if (!monthValue || state.monthlyProfileCache.has(monthValue)) {
    return;
  }

  const sessions = [];
  for (const isoDate of listDatesInMonth(monthValue)) {
    try {
      const prices = await fetchPrices(isoDate);
      if (!prices.length || !prices[18]) {
        continue;
      }
      const startDate = buildLocalDate(isoDate, 18);
      const type = startDate.getDay() === 0 || startDate.getDay() === 6 ? "weekend" : "weekday";
      sessions.push({
        date: isoDate,
        type,
        session: calculateSessionForStart(startDate, {
          monthlyUsageBeforeSauna: 0,
          existingPeak: 0,
        }),
      });
    } catch (error) {
      // Missing historical days are acceptable.
    }
  }

  state.monthlyProfileCache.set(monthValue, buildMonthlyProfileSummary(monthValue, sessions));
}

function render() {
  if (!state.selectedDayPrices.length) {
    showErrorState(new Error("Ingen priser tilgjengelig ennå."));
    return;
  }

  updateTopSummary();
  renderScenarios();
  renderMonthlyCalculator();
  renderHourlyChart();
  renderHistoryStrip();
  renderHourlyTable();
}

function updateTopSummary() {
  const prices = state.selectedDayPrices;
  const dailyAverage = average(prices.map((item) => item.NOK_per_kWh));
  const currentHour = getCurrentHourPrice(prices);

  elements.dailyAveragePrice.textContent = `${formatKr(dailyAverage)} eks. mva`;
  if (currentHour) {
    elements.currentHourPrice.textContent = `${formatKr(currentHour.NOK_per_kWh)} eks. mva`;
    elements.currentHourRange.textContent = formatHourRange(currentHour.time_start);
  } else {
    elements.currentHourPrice.textContent = "Velg starttid";
    elements.currentHourRange.textContent = "Ingen nåværende time på valgt dag";
  }
}

function renderScenarios() {
  const calc = calculateSessionForStart(buildLocalDate(state.selectedDate, Number(elements.startTimeInput.value)));
  const cards = [
    {
      name: "Spot uten støtte",
      total: calc.spotWithoutSupport.total,
      description: "Ren spotpris fra API-et med mva, pluss Elvia energiledd.",
    },
    {
      name: "Spot med strømstøtte",
      total: calc.spotWithSupport.total,
      description: "Trekker fra støtte i timer over 77 øre/kWh ekskl. mva, innenfor månedsgrensen.",
    },
    {
      name: "Norgespris",
      total: calc.norgespris.total,
      description: "Fast 50 øre/kWh inkl. mva for strømleddet, pluss nettleie.",
    },
  ];

  elements.scenarioCards.innerHTML = cards
    .map(
      (card) => `
        <article class="scenario-card">
          <div>
            <span>${card.name}</span>
            <p>${card.description}</p>
          </div>
          <strong>${formatKr(card.total)}</strong>
        </article>
      `
    )
    .join("");

  elements.energyUsed.textContent = `${calc.energyKwh.toFixed(2)} kWh`;
  elements.stepImpact.textContent = calc.stepImpact.summary;
  elements.sessionSummary.textContent = calc.summary;
}

function renderMonthlyCalculator() {
  const sessionsPerMonth = Number(elements.sessionsPerMonthInput.value);
  const monthlyUsageBeforeSauna = Number(elements.monthlyUsageInput.value);
  const mode = elements.monthlyTimingInput.value;
  const monthValue = elements.monthlyMonthInput.value;
  const weighted = getWeightedMonthlySession(mode, state.monthlyProfileCache.get(monthValue));

  if (!weighted) {
    elements.monthlyScenarioCards.innerHTML = `
      <article class="scenario-card">
        <div>
          <span>Ingen månedsdata</span>
          <p>Fant ikke tilstrekkelige NO1-priser for valgt måned. Prøv en annen måned fra og med desember 2021.</p>
        </div>
        <strong>-</strong>
      </article>
    `;
    elements.monthlySaunaUsage.textContent = "-";
    elements.monthlyTotalUsage.textContent = "-";
    elements.monthlyPriceBasis.textContent = "Ingen prisgrunnlag tilgjengelig.";
    return;
  }

  const monthlyEnergyKwh = weighted.energyKwh * sessionsPerMonth;
  const quotaRemaining = Math.max(0, SUBSIDY_CAP_KWH - monthlyUsageBeforeSauna);
  const quotaFactor = monthlyEnergyKwh === 0 ? 0 : Math.min(1, quotaRemaining / monthlyEnergyKwh);
  const supportRatePerSession =
    weighted.spotRate - (weighted.spotRate - weighted.supportRate) * quotaFactor;
  const norgesprisRatePerSession =
    weighted.spotRate - (weighted.spotRate - weighted.norgesprisRate) * quotaFactor;
  const totalUsage = monthlyUsageBeforeSauna + monthlyEnergyKwh;

  const cards = [
    {
      name: "Spot uten støtte",
      total: weighted.spotRate * sessionsPerMonth,
      description: "Estimert med representative kveld-/helgeøkter i NO1.",
    },
    {
      name: "Spot med strømstøtte",
      total: supportRatePerSession * sessionsPerMonth,
      description: "Tar hensyn til at bare forbruk innenfor 5 000 kWh/mnd får støtte.",
    },
    {
      name: "Norgespris",
      total: norgesprisRatePerSession * sessionsPerMonth,
      description: "Fast kraftpris innenfor 5 000 kWh/mnd, ellers spot.",
    },
  ];

  elements.monthlyScenarioCards.innerHTML = cards
    .map(
      (card) => `
        <article class="scenario-card">
          <div>
            <span>${card.name}</span>
            <p>${card.description}</p>
          </div>
          <strong>${formatKr(card.total)}</strong>
        </article>
      `
    )
    .join("");

  elements.monthlySaunaUsage.textContent = `${monthlyEnergyKwh.toFixed(1)} kWh`;
  elements.monthlyTotalUsage.textContent = `${totalUsage.toFixed(1)} kWh`;
  elements.monthlyPriceBasis.textContent = describeMonthlyBasis(monthValue, mode, weighted.sessions);
}

function calculateSessionForStart(startDate, overrides = {}) {
  const warmupMinutes = Number(elements.warmupMinutesInput.value);
  const sessionMinutes = Number(elements.sessionMinutesInput.value);
  const usageLoadShare = Number(elements.usageLoadInput.value) / 100;
  const monthlyUsageBeforeSauna =
    overrides.monthlyUsageBeforeSauna ?? Number(elements.monthlyUsageInput.value);
  const existingPeak = overrides.existingPeak ?? Number(elements.existingPeakInput.value);
  const totalMinutes = warmupMinutes + sessionMinutes;

  const hourSegments = {};
  let energyKwh = 0;

  for (let minute = 0; minute < totalMinutes; minute += 1) {
    const at = new Date(startDate.getTime() + minute * 60_000);
    const hourKey = `${at.getHours()}`.padStart(2, "0");
    const slotIndex = `${toIsoDate(at)}-${hourKey}`;
    const isWarmup = minute < warmupMinutes;
    const powerKw = isWarmup ? SAUNA_POWER_KW : SAUNA_POWER_KW * usageLoadShare;
    const energyThisMinute = powerKw / 60;
    energyKwh += energyThisMinute;

    if (!hourSegments[slotIndex]) {
      hourSegments[slotIndex] = {
        hourKey,
        hourStart: new Date(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours()),
        energyKwh: 0,
        maxKw: 0,
      };
    }

    hourSegments[slotIndex].energyKwh += energyThisMinute;
    hourSegments[slotIndex].maxKw = Math.max(hourSegments[slotIndex].maxKw, powerKw);
  }

  let remainingQuota = Math.max(0, SUBSIDY_CAP_KWH - monthlyUsageBeforeSauna);
  let spotWithoutSupport = 0;
  let spotWithSupport = 0;
  let norgespris = 0;
  let newPeak = existingPeak;

  Object.values(hourSegments).forEach((segment) => {
    if (!segment) {
      return;
    }
    const dayPrices = state.priceCache.get(toIsoDate(segment.hourStart)) ?? [];
    const priceSlot = dayPrices[segment.hourStart.getHours()];
    if (!priceSlot) {
      return;
    }
    const spotExVat = priceSlot.NOK_per_kWh;
    const spotInclVat = spotExVat * VAT_MULTIPLIER;
    const networkRate = isNightOrWeekend(segment.hourStart) ? ELVIA.energyNightInclVat : ELVIA.energyDayInclVat;
    const quotaCoveredKwh = Math.min(segment.energyKwh, remainingQuota);
    const quotaExceededKwh = segment.energyKwh - quotaCoveredKwh;
    remainingQuota -= quotaCoveredKwh;

    const supportPerKwh = Math.max(0, (spotExVat - SUPPORT_THRESHOLD_EX_VAT) * SUPPORT_SHARE * VAT_MULTIPLIER);

    spotWithoutSupport += segment.energyKwh * (spotInclVat + networkRate);
    spotWithSupport += quotaCoveredKwh * (spotInclVat - supportPerKwh + networkRate);
    spotWithSupport += quotaExceededKwh * (spotInclVat + networkRate);
    norgespris += quotaCoveredKwh * (NORGESPRIS_EX_VAT * VAT_MULTIPLIER + networkRate);
    norgespris += quotaExceededKwh * (spotInclVat + networkRate);

    newPeak = Math.max(newPeak, existingPeak + segment.maxKw);
  });

  const currentStep = findStep(existingPeak);
  const proposedStep = findStep(newPeak);
  const monthlyDelta = Math.max(0, proposedStep.monthly - currentStep.monthly);

  return {
    energyKwh,
    summary: `${warmupMinutes} min oppvarming + ${sessionMinutes} min bruk ved ${Math.round(usageLoadShare * 100)} % last.`,
    stepImpact: {
      summary:
        monthlyDelta > 0
          ? `Kan flytte deg fra trinn ${currentStep.level} til ${proposedStep.level}: +${formatKr(monthlyDelta)}/mnd hvis økten blir blant månedens tre høyeste døgnmakser.`
          : `Ingen ny trinnøkning med dagens antagelse. Forblir i trinn ${currentStep.level}.`,
    },
    spotWithoutSupport: { total: spotWithoutSupport },
    spotWithSupport: { total: Math.max(0, spotWithSupport) },
    norgespris: { total: norgespris },
  };
}

function renderHourlyChart() {
  const canvas = elements.hourlyChart;
  const context = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  context.clearRect(0, 0, width, height);

  const prices = state.selectedDayPrices.map((item) => item.NOK_per_kWh);
  const maxPrice = Math.max(...prices, 0.01);
  const chartLeft = 36;
  const chartRight = width - 16;
  const chartTop = 16;
  const chartBottom = height - 40;
  const chartWidth = chartRight - chartLeft;
  const chartHeight = chartBottom - chartTop;

  context.strokeStyle = "rgba(124, 47, 15, 0.18)";
  context.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const y = chartTop + (chartHeight / 4) * i;
    context.beginPath();
    context.moveTo(chartLeft, y);
    context.lineTo(chartRight, y);
    context.stroke();
  }

  context.strokeStyle = "#b85722";
  context.lineWidth = 3;
  context.beginPath();
  prices.forEach((price, index) => {
    const x = chartLeft + (chartWidth / 23) * index;
    const y = chartBottom - (price / maxPrice) * chartHeight;
    if (index === 0) {
      context.moveTo(x, y);
    } else {
      context.lineTo(x, y);
    }
  });
  context.stroke();

  const gradient = context.createLinearGradient(0, chartTop, 0, chartBottom);
  gradient.addColorStop(0, "rgba(184, 87, 34, 0.22)");
  gradient.addColorStop(1, "rgba(184, 87, 34, 0)");
  context.lineTo(chartRight, chartBottom);
  context.lineTo(chartLeft, chartBottom);
  context.closePath();
  context.fillStyle = gradient;
  context.fill();

  context.fillStyle = "#685646";
  context.font = '12px "Avenir Next", sans-serif';
  [0, 6, 12, 18, 23].forEach((hour) => {
    const x = chartLeft + (chartWidth / 23) * hour;
    context.fillText(`${`${hour}`.padStart(2, "0")}:00`, x - 12, height - 14);
  });
}

function renderHourlyTable() {
  elements.hourlyTable.innerHTML = state.selectedDayPrices
    .map((item) => {
      const date = new Date(item.time_start);
      return `
        <div class="hourly-item">
          <strong>${`${date.getHours()}`.padStart(2, "0")}:00</strong><br />
          ${formatKr(item.NOK_per_kWh)} eks. mva
        </div>
      `;
    })
    .join("");
}

function renderHistoryStrip() {
  elements.historyStrip.innerHTML = state.history
    .map((item) => {
      const date = new Date(`${item.date}T12:00:00`);
      const label = `${`${date.getDate()}`.padStart(2, "0")}.${`${date.getMonth() + 1}`.padStart(2, "0")}`;
      return `
        <div class="history-item">
          <span>${label}</span>
          <strong>${formatKr(item.average)}</strong>
        </div>
      `;
    })
    .join("");
}

function showErrorState(error) {
  setLoading(false);
  elements.currentHourPrice.textContent = "Kunne ikke laste";
  elements.currentHourRange.textContent = error.message;
  elements.dailyAveragePrice.textContent = "-";
  elements.scenarioCards.innerHTML = `
    <article class="scenario-card">
      <div>
        <span>Feil ved lasting</span>
        <p>Sjekk nettverk eller prøv en annen dato. Historiske priser finnes normalt tilbake til 1. desember 2021.</p>
      </div>
      <strong>-</strong>
    </article>
  `;
}

async function runWithLoading(task) {
  setLoading(true);
  try {
    await task();
  } finally {
    setLoading(false);
  }
}

function setLoading(isLoading) {
  state.loadingCount = Math.max(0, state.loadingCount + (isLoading ? 1 : -1));
  elements.loadingOverlay.hidden = state.loadingCount === 0;
}

function fillTimeOptions() {
  const options = Array.from({ length: 24 }, (_, hour) => {
    const label = `${`${hour}`.padStart(2, "0")}:00`;
    return `<option value="${hour}">${label}</option>`;
  });
  elements.startTimeInput.innerHTML = options.join("");
  elements.startTimeInput.value = `${new Date().getHours()}`;
}

function fillMonthOptions() {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth() + 1;
  const years = [currentYear, currentYear - 1];
  const options = [];

  years.forEach((year) => {
    const maxMonth = year === currentYear ? currentMonth : 12;
    for (let month = maxMonth; month >= 1; month -= 1) {
      const value = `${year}-${`${month}`.padStart(2, "0")}`;
      const label = formatMonthLabel(value);
      options.push(`<option value="${value}">${label}</option>`);
    }
  });

  elements.monthlyMonthInput.innerHTML = options.join("");
}

function setDefaultDate() {
  elements.dateInput.value = state.today;
  state.selectedDate = state.today;
}

function refreshRangeLabels() {
  elements.warmupMinutesValue.textContent = `${elements.warmupMinutesInput.value} min`;
  elements.sessionMinutesValue.textContent = `${elements.sessionMinutesInput.value} min`;
  elements.usageLoadValue.textContent = `${elements.usageLoadInput.value} % av 6 kW`;
}

function findStep(peakKw) {
  return ELVIA.steps.find((step) => peakKw >= step.min && peakKw < step.max) ?? ELVIA.steps.at(-1);
}

function getCurrentHourPrice(prices) {
  const now = new Date();
  const isSelectedToday = state.selectedDate === toIsoDate(now);
  if (!isSelectedToday) {
    return prices[Number(elements.startTimeInput.value)] ?? null;
  }
  return prices[now.getHours()] ?? null;
}

function isNightOrWeekend(date) {
  const day = date.getDay();
  const hour = date.getHours();
  const weekend = day === 0 || day === 6;
  const night = hour < 6 || hour >= 22;
  return weekend || night;
}

function formatHourRange(isoString) {
  const start = new Date(isoString);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return `${`${start.getHours()}`.padStart(2, "0")}:00-${`${end.getHours()}`.padStart(2, "0")}:00`;
}

function formatKr(value) {
  return `${value.toFixed(2).replace(".", ",")} kr`;
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function describeMonthlyBasis(monthValue, mode, sessions) {
  const labels = {
    mixed: "50 % helg kl. 18 og 50 % hverdager kl. 18",
    weekday: "Hverdager kl. 18 i valgt måned",
    weekend: "Helg kl. 18 i valgt måned",
  };
  const spotSamples = sessions
    .map((item) => `${item.label}: ${formatKr(item.session.spotWithoutSupport.total)} per økt`)
    .join(" · ");
  return `${formatMonthLabel(monthValue)}. ${labels[mode]}. ${spotSamples}`;
}

function getMonthlyTimingScenarios(mode) {
  if (mode === "weekday") {
    return [{ type: "weekday", weight: 1, label: "Hverdagskveld" }];
  }
  if (mode === "weekend") {
    return [{ type: "weekend", weight: 1, label: "Helg" }];
  }
  return [
    { type: "weekday", weight: 0.5, label: "Hverdagskveld" },
    { type: "weekend", weight: 0.5, label: "Helg" },
  ];
}

function getWeightedMonthlySession(mode, monthlyProfile) {
  if (!monthlyProfile) {
    return null;
  }
  const scenarios = getMonthlyTimingScenarios(mode);
  const sessions = [];
  let totalWeight = 0;
  let energyKwh = 0;
  let spotRate = 0;
  let supportRate = 0;
  let norgesprisRate = 0;

  scenarios.forEach((scenario) => {
    const profile = monthlyProfile[scenario.type];
    if (!profile) {
      return;
    }
    sessions.push({
      label: scenario.label,
      session: {
        spotWithoutSupport: { total: profile.spotWithoutSupport },
      },
    });
    totalWeight += scenario.weight;
    energyKwh += profile.energyKwh * scenario.weight;
    spotRate += profile.spotWithoutSupport * scenario.weight;
    supportRate += profile.spotWithSupport * scenario.weight;
    norgesprisRate += profile.norgespris * scenario.weight;
  });

  if (totalWeight === 0) {
    return null;
  }

  return {
    sessions,
    energyKwh: energyKwh / totalWeight,
    spotRate: spotRate / totalWeight,
    supportRate: supportRate / totalWeight,
    norgesprisRate: norgesprisRate / totalWeight,
  };
}

function buildMonthlyProfileSummary(monthValue, sessions) {
  const summary = {
    monthValue,
    weekday: null,
    weekend: null,
  };

  ["weekday", "weekend"].forEach((type) => {
    const subset = sessions.filter((item) => item.type === type);
    if (!subset.length) {
      return;
    }
    summary[type] = {
      count: subset.length,
      energyKwh: average(subset.map((item) => item.session.energyKwh)),
      spotWithoutSupport: average(subset.map((item) => item.session.spotWithoutSupport.total)),
      spotWithSupport: average(subset.map((item) => item.session.spotWithSupport.total)),
      norgespris: average(subset.map((item) => item.session.norgespris.total)),
    };
  });

  return summary;
}

function listDatesInMonth(monthValue) {
  const [year, month] = monthValue.split("-").map(Number);
  const today = new Date();
  const isCurrentMonth = year === today.getFullYear() && month === today.getMonth() + 1;
  const days = isCurrentMonth ? today.getDate() : new Date(year, month, 0).getDate();
  return Array.from({ length: days }, (_, index) => {
    const day = `${index + 1}`.padStart(2, "0");
    return `${year}-${`${month}`.padStart(2, "0")}-${day}`;
  });
}

function formatMonthLabel(monthValue) {
  const [year, month] = monthValue.split("-").map(Number);
  return new Intl.DateTimeFormat("nb-NO", { month: "long", year: "numeric" }).format(
    new Date(year, month - 1, 1)
  );
}

function toIsoDate(date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftIsoDate(isoDate, dayDelta) {
  const date = new Date(`${isoDate}T12:00:00`);
  date.setDate(date.getDate() + dayDelta);
  return toIsoDate(date);
}

function buildLocalDate(isoDate, hour = 0) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day, hour, 0, 0, 0);
}

function setDefaultMonth() {
  const monthValue = state.today.slice(0, 7);
  elements.monthlyMonthInput.value = monthValue;
  state.selectedMonth = monthValue;
}

init();
