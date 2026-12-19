import './styles.css';

type PlansPayload = {
  plans?: string[];
  currency?: string;
  error?: string;
};

const variant = import.meta.env.VITE_DEMO_VARIANT === 'head' ? 'head' : 'base';
const pathname = window.location.pathname;
const app = document.getElementById('app');

function renderHome(root: HTMLElement): void {
  const isHead = variant === 'head';
  root.innerHTML = `
    <div class="page-shell ${isHead ? 'variant-head' : 'variant-base'}">
      <header class="site-header ${isHead ? 'site-header--accent' : ''}">
        <a class="brand" href="/">Acme Cloud</a>
        <nav class="site-nav">
          <a href="/">Overview</a>
          <a href="/pricing">Pricing</a>
        </nav>
      </header>
      <main class="hero">
        <h1>Ship frontend changes with runtime checks</h1>
        <p class="hero-copy">
          Compare desktop and mobile snapshots, layout health, console output, and API responses before merging.
        </p>
        <a class="cta-button ${isHead ? 'cta-button--head' : ''}" href="/pricing">
          ${isHead ? 'Explore pricing plans' : 'View pricing'}
        </a>
      </main>
    </div>
  `;
}

async function renderPricing(root: HTMLElement): Promise<void> {
  const isHead = variant === 'head';

  root.innerHTML = `
    <div class="page-shell ${isHead ? 'variant-head' : 'variant-base'}">
      <header class="site-header">
        <a class="brand" href="/">Acme Cloud</a>
        <nav class="site-nav">
          <a href="/">Overview</a>
          <a href="/pricing">Pricing</a>
        </nav>
      </header>
      <main class="pricing-main">
        <h1>Plans and pricing</h1>
        <p class="hero-copy">Simple pricing for local and pull request reviews.</p>
        ${
          isHead
            ? `
          <div class="pricing-wide-banner">
            Annual enterprise bundle promo banner fixed at 520px width
          </div>
          <img class="pricing-badge" src="/missing-badge.png" alt="Badge" />
        `
            : ''
        }
        <section id="plans-grid" class="plans-grid">
          <p class="loading-state">Loading plans...</p>
        </section>
      </main>
    </div>
  `;

  if (isHead) {
    console.error('Pricing tier sync failed');
  }

  const plansGrid = document.getElementById('plans-grid');
  if (!plansGrid) {
    return;
  }

  try {
    const response = await fetch('/api/plans');
    const data = (await response.json()) as PlansPayload;

    if (!response.ok || !Array.isArray(data.plans)) {
      plansGrid.innerHTML = `<p class="error-state">Failed to load plans: ${data.error ?? response.status}</p>`;
      return;
    }

    const currency = data.currency ?? 'USD';
    plansGrid.innerHTML = data.plans
      .map(
        (plan, index) => `
          <article class="plan-card">
            <h2>${plan}</h2>
            <p class="plan-price">${index === 0 ? `0 ${currency}` : `29 ${currency}`}</p>
            <p class="plan-desc">Includes desktop and mobile runtime diffs.</p>
          </article>
        `,
      )
      .join('');
  } catch {
    plansGrid.innerHTML = '<p class="error-state">Network error while loading plans.</p>';
  }
}

if (app) {
  if (pathname === '/pricing') {
    void renderPricing(app);
  } else {
    renderHome(app);
  }
}
