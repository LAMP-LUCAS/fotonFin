(function (root) {
  const $ = id => document.getElementById(id);
  const charts = {};

  function destroyAll() {
    Object.keys(charts).forEach(key => {
      if (charts[key]) charts[key].destroy();
      delete charts[key];
    });
  }

  function resizeAll() {
    Object.values(charts).forEach(chart => chart && chart.resize());
  }

  function render({ appContainer, filteredData, currentStatement }) {
    if (!appContainer.classList.contains('dashboard-open')) return;

    let credit = 0;
    let debit = 0;
    filteredData.forEach(t => {
      const value = parseFloat(t.amount);
      if (value >= 0) credit += value;
      else debit += Math.abs(value);
    });

    $('kpiCredit').textContent = Utils.formatBR(credit);
    $('kpiDebit').textContent = Utils.formatBR(debit);
    const net = credit - debit;
    $('kpiNet').textContent = Utils.formatBR(net);
    $('kpiNet').style.color = net >= 0 ? 'var(--success)' : 'var(--danger)';
    $('kpiCount').textContent = filteredData.length;

    if (typeof Chart === 'undefined') {
      LOG.warn('DASHBOARD', 'Chart.js indisponível; KPIs renderizados sem gráficos');
      return;
    }

    if (charts.creditDebit) charts.creditDebit.destroy();
    charts.creditDebit = new Chart($('chartCreditDebit'), {
      type: 'doughnut',
      data: { labels: ['Entradas', 'Saídas'], datasets: [{ data: [credit, debit], backgroundColor: ['#059669', '#dc2626'], borderWidth: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '65%', plugins: { legend: { position: 'bottom', labels: { font: { size: 11 } } } } }
    });

    const sorted = [...filteredData].sort((a, b) => a.date.localeCompare(b.date));
    const filteredNet = filteredData.reduce((sum, t) => sum + parseFloat(t.amount), 0);
    let running = currentStatement.balance.amount - filteredNet;
    const labels = [];
    const balData = [];
    sorted.forEach(t => {
      running += parseFloat(t.amount);
      labels.push(`${t.date.substring(6, 8)}/${t.date.substring(4, 6)}`);
      balData.push(running);
    });
    if (charts.balance) charts.balance.destroy();
    charts.balance = new Chart($('chartBalance'), {
      type: 'line',
      data: { labels, datasets: [{ data: balData, borderColor: '#4f46e5', backgroundColor: 'rgba(79,70,229,0.1)', fill: true, tension: 0.3, pointRadius: 2, borderWidth: 2 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => 'Saldo: ' + Utils.formatBR(c.parsed.y) } } },
        scales: { x: { display: false }, y: { ticks: { font: { size: 10 }, callback: v => 'R$' + v.toLocaleString('pt-BR') } } }
      }
    });

    const counterparties = {};
    filteredData.forEach(t => {
      const key = (t.name || 'Desconhecido').substring(0, 28);
      counterparties[key] = (counterparties[key] || 0) + Math.abs(parseFloat(t.amount));
    });
    const top = Object.entries(counterparties).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (charts.top) charts.top.destroy();
    charts.top = new Chart($('chartTopCounterparties'), {
      type: 'bar',
      data: { labels: top.map(x => x[0]), datasets: [{ data: top.map(x => x[1]), backgroundColor: '#4f46e5', borderRadius: 4 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => 'R$ ' + c.parsed.x.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) } } },
        scales: { x: { ticks: { font: { size: 10 }, callback: v => 'R$' + v.toLocaleString('pt-BR') } }, y: { ticks: { font: { size: 10 } } } }
      }
    });

    const daily = {};
    filteredData.forEach(t => {
      const day = `${t.date.substring(6, 8)}/${t.date.substring(4, 6)}`;
      daily[day] = (daily[day] || 0) + Math.abs(parseFloat(t.amount));
    });
    const entries = Object.entries(daily).sort((a, b) => {
      const [da, ma] = a[0].split('/');
      const [db, mb] = b[0].split('/');
      return (ma + da).localeCompare(mb + db);
    });
    if (charts.daily) charts.daily.destroy();
    charts.daily = new Chart($('chartDaily'), {
      type: 'bar',
      data: { labels: entries.map(x => x[0]), datasets: [{ data: entries.map(x => x[1]), backgroundColor: '#7c3aed', borderRadius: 4 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => 'R$ ' + c.parsed.y.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) } } },
        scales: { x: { ticks: { font: { size: 10 } } }, y: { ticks: { font: { size: 10 }, callback: v => 'R$' + v.toLocaleString('pt-BR') } } }
      }
    });

    LOG.success('DASHBOARD', 'Dashboard renderizado', { count: filteredData.length, credit, debit, net });
  }

  const api = { render, destroyAll, resizeAll };
  root.DashboardView = api;
  if (typeof globalThis !== 'undefined') globalThis.DashboardView = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);