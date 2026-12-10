'use client';

import React from 'react';
import {Archive, Boxes, Circle, Ruler, Shapes} from 'lucide-react';

import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {formatCompact, formatCount} from '@/lib/format';

import {NavSectionLabel, SidebarMenuItem} from './SidebarMenuItem';

interface EntitiesNavSectionProps {
  basePath: string;
  isCollapsed: boolean;
  isMobileOpen: boolean;
  isItemActive: (segment: string) => boolean;
  closeMobile: () => void;
}

export function EntitiesNavSection({
  basePath,
  isCollapsed,
  isMobileOpen,
  isItemActive,
  closeMobile,
}: EntitiesNavSectionProps) {
  const {metadata} = useProblemMetadata();
  const collapsed = isCollapsed && !isMobileOpen;

  if (!metadata) {
    return null;
  }

  const scopeNames = metadata.scopeNames ?? [];
  const partitionNames = metadata.partitionNames ?? [];
  const dynamicDimensionNames = metadata.dynamicDimensionNames ?? [];

  const isScopeActive =
    isItemActive('/scopes') ||
    scopeNames.some(name =>
      isItemActive(`/entity/${encodeURIComponent(name)}`),
    );
  const isPartitionActive =
    isItemActive('/partitions') || isItemActive('/partition/');
  const isDynamicDimActive = isItemActive('/dynamic-dimensions');

  return (
    <div className="space-y-0.5">
      {!collapsed && <NavSectionLabel>Entities</NavSectionLabel>}

      <SidebarMenuItem
        href={`${basePath}/entity/${encodeURIComponent(metadata.objectName)}`}
        icon={Circle}
        title={metadata.objectName}
        subLabel={
          metadata.objectName.toLowerCase() === 'object' ? undefined : 'Object'
        }
        count={formatCompact(metadata.numObjects)}
        isActive={isItemActive(
          `/entity/${encodeURIComponent(metadata.objectName)}`,
        )}
        isCollapsed={collapsed}
        onClick={closeMobile}
        tooltip={`${metadata.objectName} (object) · ${formatCount(metadata.numObjects)} rows`}
      />
      <SidebarMenuItem
        href={`${basePath}/entity/${encodeURIComponent(metadata.containerName)}`}
        icon={Archive}
        title={metadata.containerName}
        subLabel={
          metadata.containerName.toLowerCase() === 'container'
            ? undefined
            : 'Container'
        }
        count={formatCompact(metadata.numContainers)}
        isActive={isItemActive(
          `/entity/${encodeURIComponent(metadata.containerName)}`,
        )}
        isCollapsed={collapsed}
        onClick={closeMobile}
        tooltip={`${metadata.containerName} (container) · ${formatCount(metadata.numContainers)} rows`}
      />

      {scopeNames.length > 0 && (
        <SidebarMenuItem
          href={`${basePath}/scopes`}
          icon={Boxes}
          title="Scopes"
          count={scopeNames.length}
          isActive={isScopeActive}
          isCollapsed={collapsed}
          onClick={closeMobile}
          tooltip={`Scopes · ${formatCount(scopeNames.length)} grouping levels`}
        />
      )}

      {partitionNames.length > 0 && (
        <SidebarMenuItem
          href={`${basePath}/partitions`}
          icon={Shapes}
          title="Partitions"
          count={partitionNames.length}
          isActive={isPartitionActive}
          isCollapsed={collapsed}
          onClick={closeMobile}
          tooltip={`Partitions · ${formatCount(partitionNames.length)} object groupings`}
        />
      )}

      {dynamicDimensionNames.length > 0 && (
        <SidebarMenuItem
          href={`${basePath}/dynamic-dimensions`}
          icon={Ruler}
          title="Dynamic dims"
          count={dynamicDimensionNames.length}
          isActive={isDynamicDimActive}
          isCollapsed={collapsed}
          onClick={closeMobile}
          tooltip={`Dynamic dimensions · ${formatCount(dynamicDimensionNames.length)} lookup tables`}
        />
      )}
    </div>
  );
}
