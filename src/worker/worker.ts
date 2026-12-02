// Module worker: parsing and catalog work stay off the main thread.
import {expose, transfer} from 'comlink';
import {createChartApi, transferables, type ChartApi} from './api.ts';

const api = createChartApi();

const exposed: ChartApi = {
  ...api,
  async loadChart(fileName, picture, source) {
    const list = await api.loadChart(fileName, picture, source);
    return transfer(list, transferables(list));
  },
};

expose(exposed);
