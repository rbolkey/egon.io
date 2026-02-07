import { Injectable } from '@angular/core';
import { ElementRegistryService } from 'src/app/domain/services/element-registry.service';
import { ModelerService } from 'src/app/tools/modeler/services/modeler.service';
import { BusinessObject } from 'src/app/domain/entities/businessObject';
import { ActivityBusinessObject } from 'src/app/domain/entities/activityBusinessObject';
import { GroupBusinessObject } from 'src/app/domain/entities/groupBusinessObject';
import { ElementTypes } from 'src/app/domain/entities/elementTypes';
import { Waypoint } from 'src/app/domain/entities/waypoint';
import { CanvasObject } from 'src/app/domain/entities/canvasObject';
import { ActivityCanvasObject } from 'src/app/domain/entities/activityCanvasObject';
import { GroupCanvasObject } from 'src/app/domain/entities/groupCanvasObject';
import type {
  ELK,
  ElkNode,
  ElkExtendedEdge,
  ElkEdgeSection,
  ElkLabel,
} from 'elkjs';

const DEFAULT_ELK_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.layered.spacing.nodeNodeBetweenLayers': '120',
  'elk.spacing.nodeNode': '80',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '30',
  'elk.layered.spacing.edgeNodeBetweenLayers': '40',
  'elk.edgeRouting': 'POLYLINE',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.edge.labels.placement': 'CENTER',
};

const CHAR_WIDTH_PX = 7;
const LABEL_HEIGHT_PX = 14;
const MIN_NODE_WIDTH = 75;
const NODE_HEIGHT = 90;
const GROUP_PADDING = '[top=30,left=20,bottom=20,right=20]';

@Injectable({
  providedIn: 'root',
})
export class AutoLayoutService {
  private elkPromise: Promise<ELK> | undefined;

  constructor(
    private elementRegistryService: ElementRegistryService,
    private modelerService: ModelerService,
  ) {}

  private getElk(): Promise<ELK> {
    if (!this.elkPromise) {
      this.elkPromise = import('elkjs/lib/elk.bundled.js').then(
        (mod) => new mod.default(),
      );
    }
    return this.elkPromise;
  }

  async applyAutoLayout(): Promise<void> {
    const allCanvasObjects = this.elementRegistryService.getAllCanvasObjects();
    const activities = this.elementRegistryService.getAllActivities();
    const groups = this.elementRegistryService.getAllGroups();

    const hasNodes = allCanvasObjects.some(
      (obj) =>
        obj.type.includes(ElementTypes.ACTOR) ||
        obj.type.includes(ElementTypes.WORKOBJECT),
    );
    if (!hasNodes && groups.length === 0) {
      return;
    }

    const preLayoutStory: BusinessObject[] = JSON.parse(
      JSON.stringify(this.modelerService.getStory()),
    );

    const { graph, parentMap } = this.buildElkGraph(
      allCanvasObjects,
      activities,
      groups,
    );

    let layoutResult: ElkNode;
    try {
      const elk = await this.getElk();
      layoutResult = await elk.layout(graph);
    } catch (error) {
      console.warn('Auto-layout failed:', error);
      return;
    }

    const updatedStory = this.applyElkPositions(
      layoutResult,
      parentMap,
      preLayoutStory,
    );

    this.modelerService.applyStoryUpdate(updatedStory);
  }

  private buildElkGraph(
    allCanvasObjects: CanvasObject[],
    activities: ActivityCanvasObject[],
    groups: GroupCanvasObject[],
  ): { graph: ElkNode; parentMap: Map<string, string> } {
    const parentMap = new Map<string, string>();
    const groupIds = new Set(groups.map((g) => g.id));

    // Build group-to-parent mapping
    const nodeToGroup = new Map<string, string>();
    for (const group of groups) {
      if (group.children && group.children.length > 0) {
        for (const child of group.children) {
          nodeToGroup.set(child.id, group.id);
        }
      }
      // Check if group is nested inside another group
      if (
        group.parent &&
        'id' in group.parent &&
        groupIds.has(group.parent.id)
      ) {
        nodeToGroup.set(group.id, group.parent.id);
      }
    }

    // Fallback: use spatial containment for elements not yet assigned to a group.
    // After import, diagram-js may not establish parent-child relationships,
    // so we check whether each element's position falls within a group's bounds.
    if (groups.length > 0) {
      for (const obj of allCanvasObjects) {
        if (
          groupIds.has(obj.id) ||
          nodeToGroup.has(obj.id) ||
          obj.type === ElementTypes.TEXTANNOTATION ||
          obj.type === ElementTypes.CONNECTION ||
          obj.type.includes(ElementTypes.ACTIVITY)
        ) {
          continue;
        }
        for (const group of groups) {
          if (
            obj.x >= group.x &&
            obj.x <= group.x + group.width &&
            obj.y >= group.y &&
            obj.y <= group.y + group.height
          ) {
            nodeToGroup.set(obj.id, group.id);
            break;
          }
        }
      }
    }

    // Build ELK nodes for actors/work objects (excluding annotations and connections)
    const elkNodeMap = new Map<string, ElkNode>();
    for (const obj of allCanvasObjects) {
      if (
        obj.type === ElementTypes.TEXTANNOTATION ||
        obj.type === ElementTypes.CONNECTION ||
        obj.type.includes(ElementTypes.ACTIVITY) ||
        groupIds.has(obj.id)
      ) {
        continue;
      }

      const label = obj.businessObject?.name || '';
      const nodeWidth = Math.max(MIN_NODE_WIDTH, label.length * CHAR_WIDTH_PX);
      const nodeHeight =
        obj.height && obj.height > 0 ? obj.height : NODE_HEIGHT;

      const elkNode: ElkNode = {
        id: obj.id,
        width:
          obj.width && obj.width > 0
            ? Math.max(obj.width, nodeWidth)
            : nodeWidth,
        height: nodeHeight,
        labels: label
          ? [
              {
                text: label,
                width: label.length * CHAR_WIDTH_PX,
                height: LABEL_HEIGHT_PX,
              },
            ]
          : [],
      };

      elkNodeMap.set(obj.id, elkNode);
      parentMap.set(obj.id, nodeToGroup.get(obj.id) || 'root');
    }

    // Build ELK compound nodes for groups
    const elkGroupMap = new Map<string, ElkNode>();
    for (const group of groups) {
      const elkGroup: ElkNode = {
        id: group.id,
        children: [],
        edges: [],
        layoutOptions: {
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.padding': GROUP_PADDING,
        },
      };

      if (group.businessObject?.name) {
        elkGroup.labels = [
          {
            text: group.businessObject.name,
            width: group.businessObject.name.length * CHAR_WIDTH_PX,
            height: LABEL_HEIGHT_PX,
          },
        ];
      }

      elkGroupMap.set(group.id, elkGroup);
      parentMap.set(group.id, nodeToGroup.get(group.id) || 'root');
    }

    // Place nodes inside their parent groups
    for (const [nodeId, elkNode] of elkNodeMap) {
      const groupId = nodeToGroup.get(nodeId);
      if (groupId && elkGroupMap.has(groupId)) {
        elkGroupMap.get(groupId)!.children!.push(elkNode);
      }
    }

    // Place nested groups inside parent groups
    for (const [gId, elkGroup] of elkGroupMap) {
      const parentGroupId = nodeToGroup.get(gId);
      if (parentGroupId && elkGroupMap.has(parentGroupId)) {
        elkGroupMap.get(parentGroupId)!.children!.push(elkGroup);
      }
    }

    // Sort activities by number for deterministic ordering
    const sortedActivities = [...activities].sort((a, b) => {
      const numA = a.businessObject?.number ?? Infinity;
      const numB = b.businessObject?.number ?? Infinity;
      return Number(numA) - Number(numB);
    });

    // Build ELK edges, placing them at the lowest common ancestor
    const rootEdges: ElkExtendedEdge[] = [];
    for (const activity of sortedActivities) {
      if (!activity.source || !activity.target) {
        continue;
      }

      const sourceId = activity.source.id;
      const targetId = activity.target.id;

      // Skip edges to/from elements we're not laying out
      if (!elkNodeMap.has(sourceId) && !elkGroupMap.has(sourceId)) {
        continue;
      }
      if (!elkNodeMap.has(targetId) && !elkGroupMap.has(targetId)) {
        continue;
      }

      const label = activity.businessObject?.name || '';
      const edgeLabels: ElkLabel[] = [];
      if (label) {
        edgeLabels.push({
          text: label,
          width: label.length * CHAR_WIDTH_PX,
          height: LABEL_HEIGHT_PX,
        });
      }

      const edge: ElkExtendedEdge = {
        id: activity.id,
        sources: [sourceId],
        targets: [targetId],
        labels: edgeLabels,
      };

      // Find lowest common ancestor group
      const sourceGroup = nodeToGroup.get(sourceId);
      const targetGroup = nodeToGroup.get(targetId);

      if (
        sourceGroup &&
        sourceGroup === targetGroup &&
        elkGroupMap.has(sourceGroup)
      ) {
        elkGroupMap.get(sourceGroup)!.edges!.push(edge);
      } else {
        rootEdges.push(edge);
      }
    }

    // Assemble root graph
    const rootChildren: ElkNode[] = [];

    // Add top-level nodes (not in any group)
    for (const [nodeId, elkNode] of elkNodeMap) {
      if (!nodeToGroup.has(nodeId)) {
        rootChildren.push(elkNode);
      }
    }

    // Add top-level groups (not nested in other groups)
    for (const [gId, elkGroup] of elkGroupMap) {
      if (!nodeToGroup.has(gId)) {
        rootChildren.push(elkGroup);
      }
    }

    const graph: ElkNode = {
      id: 'root',
      layoutOptions: DEFAULT_ELK_OPTIONS,
      children: rootChildren,
      edges: rootEdges,
    };

    return { graph, parentMap };
  }

  private applyElkPositions(
    layoutResult: ElkNode,
    parentMap: Map<string, string>,
    preLayoutStory: BusinessObject[],
  ): BusinessObject[] {
    // Build a flat lookup of all ELK nodes (including nested ones)
    const elkNodeLookup = new Map<string, ElkNode>();
    const collectNodes = (node: ElkNode) => {
      elkNodeLookup.set(node.id, node);
      if (node.children) {
        node.children.forEach(collectNodes);
      }
    };
    collectNodes(layoutResult);

    // Build a flat lookup of all edges
    const elkEdgeLookup = new Map<string, ElkExtendedEdge>();
    const collectEdges = (node: ElkNode) => {
      if (node.edges) {
        for (const edge of node.edges) {
          elkEdgeLookup.set(edge.id, edge);
        }
      }
      if (node.children) {
        node.children.forEach(collectEdges);
      }
    };
    collectEdges(layoutResult);

    // Build edge-to-container mapping (which node contains each edge)
    const edgeContainerMap = new Map<string, string>();
    const mapEdgeContainers = (node: ElkNode) => {
      if (node.edges) {
        for (const edge of node.edges) {
          edgeContainerMap.set(edge.id, node.id);
        }
      }
      if (node.children) {
        node.children.forEach(mapEdgeContainers);
      }
    };
    mapEdgeContainers(layoutResult);

    for (const bo of preLayoutStory) {
      if (
        bo.type === ElementTypes.TEXTANNOTATION ||
        bo.type === ElementTypes.CONNECTION
      ) {
        continue;
      }

      if (
        bo.type.includes(ElementTypes.ACTOR) ||
        bo.type.includes(ElementTypes.WORKOBJECT)
      ) {
        const elkNode = elkNodeLookup.get(bo.id);
        if (elkNode) {
          const abs = this.toAbsolutePosition(
            elkNode,
            elkNodeLookup,
            parentMap,
          );
          bo.x = abs.x;
          bo.y = abs.y;
        }
      } else if (bo.type.includes(ElementTypes.GROUP)) {
        const elkNode = elkNodeLookup.get(bo.id);
        if (elkNode) {
          const abs = this.toAbsolutePosition(
            elkNode,
            elkNodeLookup,
            parentMap,
          );
          bo.x = abs.x;
          bo.y = abs.y;
          bo.width = elkNode.width;
          bo.height = elkNode.height;
        }
      } else if (bo.type === ElementTypes.ACTIVITY) {
        const edge = elkEdgeLookup.get(bo.id);
        if (edge?.sections && edge.sections.length > 0) {
          const section = edge.sections[0];
          const containerId = edgeContainerMap.get(bo.id) || 'root';
          const waypoints = this.sectionToWaypoints(
            section,
            containerId,
            elkNodeLookup,
            parentMap,
          );
          (bo as ActivityBusinessObject).waypoints = waypoints;
        }
      }
    }

    return preLayoutStory;
  }

  private toAbsolutePosition(
    elkNode: ElkNode,
    elkNodeLookup: Map<string, ElkNode>,
    parentMap: Map<string, string>,
  ): { x: number; y: number } {
    let x = elkNode.x ?? 0;
    let y = elkNode.y ?? 0;
    let parentId = parentMap.get(elkNode.id);

    while (parentId && parentId !== 'root') {
      const parentNode = elkNodeLookup.get(parentId);
      if (parentNode) {
        x += parentNode.x ?? 0;
        y += parentNode.y ?? 0;
      }
      parentId = parentMap.get(parentId);
    }

    return { x, y };
  }

  private containerAbsoluteOffset(
    containerId: string,
    elkNodeLookup: Map<string, ElkNode>,
    parentMap: Map<string, string>,
  ): { x: number; y: number } {
    if (containerId === 'root') {
      return { x: 0, y: 0 };
    }
    const containerNode = elkNodeLookup.get(containerId);
    if (!containerNode) {
      return { x: 0, y: 0 };
    }
    return this.toAbsolutePosition(containerNode, elkNodeLookup, parentMap);
  }

  private sectionToWaypoints(
    section: ElkEdgeSection,
    containerId: string,
    elkNodeLookup: Map<string, ElkNode>,
    parentMap: Map<string, string>,
  ): Waypoint[] {
    const offset = this.containerAbsoluteOffset(
      containerId,
      elkNodeLookup,
      parentMap,
    );

    const points = [
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ];

    return points.map((p) => {
      const absX = p.x + offset.x;
      const absY = p.y + offset.y;
      return {
        x: absX,
        y: absY,
        original: {
          x: absX,
          y: absY,
        },
      };
    });
  }
}
