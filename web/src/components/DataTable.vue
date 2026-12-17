<script setup lang="ts" generic="T extends object">
import { computed, useSlots } from 'vue';
import StateView from './StateView.vue';

interface DataTableColumn {
  key: keyof T & string;
  label: string;
  width?: string;
  align?: 'left' | 'center' | 'right';
}

const props = withDefaults(defineProps<{
  columns: DataTableColumn[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyTitle?: string;
  emptyMessage?: string;
  actionsLabel?: string;
}>(), {
  loading: false,
  emptyTitle: '暂无数据',
  emptyMessage: '',
  actionsLabel: '操作',
});

const hasActions = computed(() => Boolean(useSlots().actions));
const showLoading = computed(() => props.loading && props.rows.length === 0);
const showEmpty = computed(() => !props.loading && props.rows.length === 0);

function cellText(row: T, column: DataTableColumn): string {
  const value = row[column.key];
  if (value === null || value === undefined) return '';
  return String(value);
}

function alignClass(align?: DataTableColumn['align']): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return '';
}
</script>

<template>
  <div class="data-table-wrap">
    <StateView
      v-if="showLoading"
      variant="loading"
      title="正在加载列表"
      message="正在读取最新数据，请稍候。"
    />
    <StateView
      v-else-if="showEmpty"
      variant="empty"
      :title="emptyTitle"
      :message="emptyMessage"
    >
      <template #actions>
        <slot name="empty-actions" />
      </template>
    </StateView>

    <template v-else>
      <div class="resource-table-scroll desktop-table">
        <table class="resource-table data-table">
          <thead>
            <tr>
              <th
                v-for="column in columns"
                :key="column.key"
                :style="column.width ? { width: column.width } : undefined"
                :class="alignClass(column.align)"
              >
                {{ column.label }}
              </th>
              <th v-if="hasActions" class="actions-col">{{ actionsLabel }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="rowKey(row)">
              <td v-for="column in columns" :key="column.key" :class="alignClass(column.align)">
                <slot name="cell" :row="row" :column="column" :value="row[column.key]">
                  {{ cellText(row, column) }}
                </slot>
              </td>
              <td v-if="hasActions">
                <div class="resource-row-actions">
                  <slot name="actions" :row="row" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="resource-mobile-cards">
        <article v-for="row in rows" :key="rowKey(row)" class="resource-card">
          <div class="resource-card-top">
            <div class="resource-card-main">
              <b>
                <slot name="mobile-title" :row="row">
                  {{ columns[0] ? cellText(row, columns[0]) : '' }}
                </slot>
              </b>
              <small>
                <slot name="mobile-subtitle" :row="row" />
              </small>
            </div>
            <slot name="mobile-status" :row="row" />
          </div>
          <div class="resource-row-actions">
            <slot name="actions" :row="row" />
          </div>
        </article>
      </div>
    </template>
  </div>
</template>

<style scoped>
.data-table-wrap {
  min-width: 0;
}
.data-table-wrap :deep(.state-view) {
  margin: 14px;
}
.resource-card-main {
  min-width: 0;
  display: grid;
  gap: 4px;
}
.text-center { text-align: center; }
.text-right { text-align: right; }
@media (max-width: 900px) {
  .data-table-wrap :deep(.state-view) {
    margin: 12px;
  }
}
</style>
