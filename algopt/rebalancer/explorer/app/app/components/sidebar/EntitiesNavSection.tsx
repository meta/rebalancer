'use client';

import React from 'react';
import {Archive, Boxes, Circle, Ruler, Shapes} from 'lucide-react';

import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {ENTITY_KIND_META} from '@/lib/entity-names';
import {formatCompact, formatCount} from '@/lib/format';

import {CollapsibleNavSection, type NavLink} from './CollapsibleNavSection';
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

  const toLinks = (section: string, names: string[]): NavLink[] =>
    names.map(name => {
      const segment = `/${section}/${encodeURIComponent(name)}`;
      return {
        key: name,
        title: name,
        href: basePath + segment,
        isActive: isItemActive(segment),
      };
    });

  return (
    <div className="space-y-0.5">
      {!collapsed && <NavSectionLabel>Entities</NavSectionLabel>}

      <SidebarMenuItem
        href={`${basePath}/entity/${encodeURIComponent(metadata.objectName)}`}
        icon={Circle}
        accentColor={ENTITY_KIND_META.object.color}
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
        accentColor={ENTITY_KIND_META.container.color}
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
        <CollapsibleNavSection
          title="Scopes"
          icon={Boxes}
          accentColor={ENTITY_KIND_META.scope.color}
          items={toLinks('entity', scopeNames)}
          isCollapsed={collapsed}
          onNavigate={closeMobile}
          disambiguate
          searchPlaceholder="Filter scopes…"
        />
      )}

      {partitionNames.length > 0 && (
        <CollapsibleNavSection
          title="Partitions"
          icon={Shapes}
          accentColor={ENTITY_KIND_META.partition.color}
          items={toLinks('partition', partitionNames)}
          isCollapsed={collapsed}
          onNavigate={closeMobile}
          disambiguate
          searchPlaceholder="Filter partitions…"
        />
      )}

      {dynamicDimensionNames.length > 0 && (
        <CollapsibleNavSection
          title="Dynamic dims"
          icon={Ruler}
          accentColor={ENTITY_KIND_META['dynamic dimension'].color}
          items={toLinks('dynamic-dimensions', dynamicDimensionNames)}
          isCollapsed={collapsed}
          onNavigate={closeMobile}
          tooltip="Dynamic dimensions"
          disambiguate
          searchPlaceholder="Filter dynamic dims…"
        />
      )}
    </div>
  );
}
