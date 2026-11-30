// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PaginationModule = typeof import('./index');
type FilterApi = typeof import('../filter/api');

const wait = (ms = 60): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

const items = (prefix: string, count = 4): string =>
  Array.from({ length: count }, (_, i) => {
    const kind = i % 2 === 0 ? 'even' : 'odd';
    return `<div data-filter-item data-filter-value="${kind}">${prefix}${i}</div>`;
  }).join('');

const list = (id: string, attrs = ''): string =>
  `<div id="${id}" data-pagination-list data-pagination-instance="${id}" data-pagination-page-size="2" data-pagination-animate="false" ${attrs}>${items(id)}</div>`;

const shown = (id: string): string[] =>
  Array.from(document.getElementById(id)!.children).map((el) => el.textContent!);

const filterChange = (selector: string): void => {
  document.querySelector(selector)!.dispatchEvent(new CustomEvent('filter:change'));
};

async function load(html: string): Promise<PaginationModule['paginationAPI']> {
  document.body.innerHTML = html;
  const { paginationAPI } = await import('./index');
  await wait();
  return paginationAPI;
}

beforeEach(() => {
  vi.resetModules();
  delete (window as unknown as { paginationAPI?: unknown }).paginationAPI;
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('filter:change', () => {
  const turnPages = async (api: PaginationModule['paginationAPI'], ids: string[]) => {
    ids.forEach((id) => api.goToPage(id, 2));
    await wait();
  };

  it('refreshes every paginated list inside the filter list', async () => {
    const api = await load(`<div data-filter-list>${list('a')}<div>${list('b')}</div></div>`);
    await turnPages(api, ['a', 'b']);
    filterChange('[data-filter-list]');
    await wait();
    expect(api.getState('a')!.currentPage).toBe(1);
    expect(api.getState('b')!.currentPage).toBe(1);
  });

  it('refreshes only the paired instance when the filter list names one', async () => {
    const api = await load(
      `<div data-filter-list data-pagination-instance="a">${list('a')}${list('b')}</div>`,
    );
    await turnPages(api, ['a', 'b']);
    filterChange('[data-filter-list]');
    await wait();
    expect(api.getState('a')!.currentPage).toBe(1);
    expect(api.getState('b')!.currentPage).toBe(2);
  });

  it('honours an instance id inherited from a wrapper', async () => {
    const api = await load(
      `<div data-pagination-instance="b"><div data-filter-list>${list('a')}${list('b')}</div></div>`,
    );
    await turnPages(api, ['a', 'b']);
    filterChange('[data-filter-list]');
    await wait();
    expect(api.getState('a')!.currentPage).toBe(2);
    expect(api.getState('b')!.currentPage).toBe(1);
  });

  it('leaves lists outside the filter list alone', async () => {
    const api = await load(`<div data-filter-list>${list('a')}</div>${list('b')}`);
    await turnPages(api, ['a', 'b']);
    filterChange('[data-filter-list]');
    await wait();
    expect(api.getState('a')!.currentPage).toBe(1);
    expect(api.getState('b')!.currentPage).toBe(2);
  });
});

describe('with the filter module', () => {
  const controls =
    '<select data-filter-field="kind"><option value="">All</option><option value="even">Even</option><option value="odd">Odd</option></select><b data-filter-count></b><b data-filter-results></b>';

  // setFilter drives the filter module without its auto-initialising entry point.
  async function loadBoth(html: string, order: 'pagination-first' | 'filter-first') {
    document.body.innerHTML = controls + html;
    const { filterAPI } = await import('../filter/api');
    if (order === 'filter-first') {
      filterAPI.setFilter(null, 'kind', 'odd');
      await wait();
    }
    const { paginationAPI } = await import('./index');
    await wait();
    return { paginationAPI, filterAPI };
  }

  const apply = async (filterAPI: FilterApi['filterAPI'], value: string) => {
    filterAPI.setFilter(null, 'kind', value);
    await wait();
  };

  const count = (attr: string): string => document.querySelector(`[${attr}]`)!.textContent!;

  it.each([
    [
      'several lists inside one filter list',
      `<div data-filter-list>${list('a')}${list('b')}</div>`,
    ],
    [
      'unmarked items, filter list is the paginated list',
      list('a', 'data-filter-list').replace(/ data-filter-item/g, ''),
    ],
  ])('filters paged-out items and restores them: %s', async (_name, html) => {
    const { filterAPI, paginationAPI } = await loadBoth(html, 'pagination-first');
    const total = document.querySelectorAll('[data-pagination-list]').length * 4;

    await apply(filterAPI, 'odd');
    expect(shown('a')).toEqual(['a1', 'a3']);
    expect(count('data-filter-count')).toBe(String(total));
    expect(count('data-filter-results')).toBe(String(total / 2));

    await apply(filterAPI, 'even');
    expect(shown('a')).toEqual(['a0', 'a2']);

    await apply(filterAPI, '');
    expect(paginationAPI.getState('a')!.totalPages).toBe(2);
    expect(paginationAPI.getItems(document.getElementById('a')!)).toHaveLength(4);
  });

  it('keeps items the filter hid before pagination started', async () => {
    const { filterAPI, paginationAPI } = await loadBoth(
      `<div data-filter-list>${list('a')}</div>`,
      'filter-first',
    );
    expect(shown('a')).toEqual(['a1', 'a3']);
    await apply(filterAPI, '');
    expect(paginationAPI.getState('a')!.totalPages).toBe(2);
  });
});

describe('animations', () => {
  afterEach(() => {
    delete (Element.prototype as unknown as { animate?: unknown }).animate;
  });

  it('handles the rejection of a cancelled animation', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', record);

    let created = 0;
    Element.prototype.animate = function animate() {
      let reject!: (reason: Error) => void;
      const finished = new Promise<Animation>((_resolve, fail) => {
        reject = fail;
      });
      created += 1;
      return { finished, cancel: () => reject(new Error('AbortError')) } as unknown as Animation;
    };

    const api = await load(list('a').replace('data-pagination-animate="false"', ''));
    api.goToPage('a', 2);
    await wait(20);
    // Supersedes the render above, which cancels its animations.
    api.refresh('a');
    await wait(900);
    process.off('unhandledRejection', record);

    expect(created).toBeGreaterThan(0);
    expect(unhandled).toEqual([]);
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-filter-item]')).map(
        (el) => el.style.willChange,
      ),
    ).toEqual(['', '']);
  });
});
