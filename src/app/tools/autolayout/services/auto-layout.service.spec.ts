import { TestBed } from '@angular/core/testing';
import { AutoLayoutService } from './auto-layout.service';
import { ElementRegistryService } from 'src/app/domain/services/element-registry.service';
import { ModelerService } from 'src/app/tools/modeler/services/modeler.service';
import { ElementTypes } from 'src/app/domain/entities/elementTypes';
import { BusinessObject } from 'src/app/domain/entities/businessObject';
import { ActivityBusinessObject } from 'src/app/domain/entities/activityBusinessObject';
import { CanvasObject } from 'src/app/domain/entities/canvasObject';
import { ActivityCanvasObject } from 'src/app/domain/entities/activityCanvasObject';
import { GroupCanvasObject } from 'src/app/domain/entities/groupCanvasObject';
import { testRoot } from 'src/app/domain/entities/rootObject';

function makeCanvasObject(
  overrides: Partial<CanvasObject> & { id: string; type: string },
): CanvasObject {
  return {
    attachers: undefined,
    host: undefined,
    parent: testRoot,
    incoming: [],
    outgoing: [],
    height: 75,
    width: 75,
    x: 0,
    y: 0,
    name: '',
    text: undefined,
    pickedColor: undefined,
    businessObject: {
      id: overrides.id,
      name: overrides.name || '',
      type: overrides.type,
      x: 0,
      y: 0,
      height: undefined,
      width: undefined,
      pickedColor: undefined,
    },
    ...overrides,
  } as CanvasObject;
}

function makeActivityCanvas(
  id: string,
  source: CanvasObject,
  target: CanvasObject,
  number: number,
  name = '',
): ActivityCanvasObject {
  const bo: ActivityBusinessObject = {
    id,
    name,
    type: ElementTypes.ACTIVITY,
    x: 0,
    y: 0,
    height: undefined,
    width: undefined,
    pickedColor: undefined,
    number,
    waypoints: [],
    source: source.id,
    target: target.id,
  };
  return {
    ...makeCanvasObject({ id, type: ElementTypes.ACTIVITY, name }),
    source,
    target,
    waypoints: [],
    businessObject: bo,
  } as ActivityCanvasObject;
}

function makeGroupCanvas(
  id: string,
  children: CanvasObject[],
  name = '',
): GroupCanvasObject {
  const group = makeCanvasObject({
    id,
    type: ElementTypes.GROUP,
    name,
    height: 200,
    width: 300,
  }) as GroupCanvasObject;
  group.children = children;
  group.businessObject = {
    id,
    name,
    type: ElementTypes.GROUP,
    x: 0,
    y: 0,
    height: 200,
    width: 300,
    pickedColor: undefined,
    children: children.map((c) => c.id),
  };
  // Set child parent refs
  for (const child of children) {
    child.parent = group as any;
  }
  return group;
}

describe('AutoLayoutService', () => {
  let service: AutoLayoutService;
  let elementRegistryService: jasmine.SpyObj<ElementRegistryService>;
  let modelerService: jasmine.SpyObj<ModelerService>;

  beforeEach(() => {
    elementRegistryService = jasmine.createSpyObj('ElementRegistryService', [
      'getAllCanvasObjects',
      'getAllActivities',
      'getAllGroups',
    ]);
    modelerService = jasmine.createSpyObj('ModelerService', [
      'getStory',
      'applyStoryUpdate',
    ]);

    TestBed.configureTestingModule({
      providers: [
        AutoLayoutService,
        {
          provide: ElementRegistryService,
          useValue: elementRegistryService,
        },
        {
          provide: ModelerService,
          useValue: modelerService,
        },
      ],
    });
    service = TestBed.inject(AutoLayoutService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should no-op on empty canvas', async () => {
    elementRegistryService.getAllCanvasObjects.and.returnValue([]);
    elementRegistryService.getAllActivities.and.returnValue([]);
    elementRegistryService.getAllGroups.and.returnValue([]);

    await service.applyAutoLayout();

    expect(modelerService.applyStoryUpdate).not.toHaveBeenCalled();
  });

  it('should layout a linear story left-to-right', async () => {
    const actor = makeCanvasObject({
      id: 'actor1',
      type: ElementTypes.ACTOR + 'Person',
      name: 'User',
    });
    const workObject = makeCanvasObject({
      id: 'wo1',
      type: ElementTypes.WORKOBJECT + 'Document',
      name: 'Order',
    });
    const activity = makeActivityCanvas(
      'act1',
      actor,
      workObject,
      1,
      'creates',
    );

    const storyBOs: BusinessObject[] = [
      { ...actor.businessObject },
      { ...workObject.businessObject },
      {
        ...activity.businessObject,
        waypoints: [],
      } as any,
    ];

    elementRegistryService.getAllCanvasObjects.and.returnValue([
      actor,
      workObject,
      activity,
    ]);
    elementRegistryService.getAllActivities.and.returnValue([activity]);
    elementRegistryService.getAllGroups.and.returnValue([]);
    modelerService.getStory.and.returnValue(storyBOs);

    await service.applyAutoLayout();

    expect(modelerService.applyStoryUpdate).toHaveBeenCalledTimes(1);
    const result = modelerService.applyStoryUpdate.calls.first().args[0];

    const actorBO = result.find((bo: BusinessObject) => bo.id === 'actor1')!;
    const woBO = result.find((bo: BusinessObject) => bo.id === 'wo1')!;
    // Left-to-right: actor should be to the left of work object
    expect(actorBO.x).toBeLessThan(woBO.x);

    // Activity should have waypoints
    const actBO = result.find(
      (bo: BusinessObject) => bo.id === 'act1',
    )! as ActivityBusinessObject;
    expect(actBO.waypoints.length).toBeGreaterThan(0);
    expect(actBO.waypoints[0].original).toBeDefined();
  });

  it('should position children inside a group', async () => {
    const actor = makeCanvasObject({
      id: 'actor1',
      type: ElementTypes.ACTOR + 'Person',
      name: 'User',
    });
    const woInGroup = makeCanvasObject({
      id: 'wo1',
      type: ElementTypes.WORKOBJECT + 'Document',
      name: 'Doc',
    });
    const group = makeGroupCanvas('group1', [woInGroup], 'My Group');

    const activity = makeActivityCanvas('act1', actor, woInGroup, 1, 'reads');

    const storyBOs: BusinessObject[] = [
      { ...actor.businessObject },
      { ...woInGroup.businessObject },
      { ...activity.businessObject, waypoints: [] } as any,
      { ...group.businessObject },
    ];

    elementRegistryService.getAllCanvasObjects.and.returnValue([
      actor,
      woInGroup,
      activity,
    ]);
    elementRegistryService.getAllActivities.and.returnValue([activity]);
    elementRegistryService.getAllGroups.and.returnValue([group]);
    modelerService.getStory.and.returnValue(storyBOs);

    await service.applyAutoLayout();

    expect(modelerService.applyStoryUpdate).toHaveBeenCalledTimes(1);
    const result = modelerService.applyStoryUpdate.calls.first().args[0];

    const groupBO = result.find((bo: BusinessObject) => bo.id === 'group1')!;
    const woBO = result.find((bo: BusinessObject) => bo.id === 'wo1')!;

    // Group should have dimensions
    expect(groupBO.width).toBeGreaterThan(0);
    expect(groupBO.height).toBeGreaterThan(0);

    // Child should be inside group bounds (absolute coordinates)
    expect(woBO.x).toBeGreaterThanOrEqual(groupBO.x);
    expect(woBO.y).toBeGreaterThanOrEqual(groupBO.y);
  });

  it('should handle cross-group edges with correct absolute waypoints', async () => {
    const actorOutside = makeCanvasObject({
      id: 'actor1',
      type: ElementTypes.ACTOR + 'Person',
      name: 'User',
    });
    const woInGroup = makeCanvasObject({
      id: 'wo1',
      type: ElementTypes.WORKOBJECT + 'Document',
      name: 'Doc',
    });
    const group = makeGroupCanvas('group1', [woInGroup], 'Group');

    const activity = makeActivityCanvas(
      'act1',
      actorOutside,
      woInGroup,
      1,
      'sends',
    );

    const storyBOs: BusinessObject[] = [
      { ...actorOutside.businessObject },
      { ...woInGroup.businessObject },
      { ...activity.businessObject, waypoints: [] } as any,
      { ...group.businessObject },
    ];

    elementRegistryService.getAllCanvasObjects.and.returnValue([
      actorOutside,
      woInGroup,
      activity,
    ]);
    elementRegistryService.getAllActivities.and.returnValue([activity]);
    elementRegistryService.getAllGroups.and.returnValue([group]);
    modelerService.getStory.and.returnValue(storyBOs);

    await service.applyAutoLayout();

    const result = modelerService.applyStoryUpdate.calls.first().args[0];
    const actBO = result.find(
      (bo: BusinessObject) => bo.id === 'act1',
    )! as ActivityBusinessObject;

    // Cross-group edge should have waypoints with absolute coordinates
    expect(actBO.waypoints.length).toBeGreaterThan(0);
    for (const wp of actBO.waypoints) {
      expect(wp.x).toBeDefined();
      expect(wp.y).toBeDefined();
      expect(wp.original.x).toEqual(wp.x);
      expect(wp.original.y).toEqual(wp.y);
    }
  });

  it('should leave text annotations in original positions', async () => {
    const actor = makeCanvasObject({
      id: 'actor1',
      type: ElementTypes.ACTOR + 'Person',
      name: 'User',
    });
    const annotation = makeCanvasObject({
      id: 'anno1',
      type: ElementTypes.TEXTANNOTATION,
      name: 'Note',
      x: 500,
      y: 500,
    });
    annotation.businessObject.x = 500;
    annotation.businessObject.y = 500;

    const storyBOs: BusinessObject[] = [
      { ...actor.businessObject },
      { ...annotation.businessObject },
    ];

    elementRegistryService.getAllCanvasObjects.and.returnValue([
      actor,
      annotation,
    ]);
    elementRegistryService.getAllActivities.and.returnValue([]);
    elementRegistryService.getAllGroups.and.returnValue([]);
    modelerService.getStory.and.returnValue(storyBOs);

    await service.applyAutoLayout();

    const result = modelerService.applyStoryUpdate.calls.first().args[0];
    const annoBO = result.find((bo: BusinessObject) => bo.id === 'anno1')!;

    expect(annoBO.x).toEqual(500);
    expect(annoBO.y).toEqual(500);
  });

  it('should sort activities by number before ELK graph construction', async () => {
    const actor = makeCanvasObject({
      id: 'actor1',
      type: ElementTypes.ACTOR + 'Person',
      name: 'A',
    });
    const wo1 = makeCanvasObject({
      id: 'wo1',
      type: ElementTypes.WORKOBJECT + 'Document',
      name: 'B',
    });
    const wo2 = makeCanvasObject({
      id: 'wo2',
      type: ElementTypes.WORKOBJECT + 'Document',
      name: 'C',
    });

    // Create activities in reverse order to verify sorting
    const act2 = makeActivityCanvas('act2', wo1, wo2, 2, 'sends');
    const act1 = makeActivityCanvas('act1', actor, wo1, 1, 'creates');

    const storyBOs: BusinessObject[] = [
      { ...actor.businessObject },
      { ...wo1.businessObject },
      { ...wo2.businessObject },
      { ...act2.businessObject, waypoints: [] } as any,
      { ...act1.businessObject, waypoints: [] } as any,
    ];

    // Return activities in reverse order
    elementRegistryService.getAllCanvasObjects.and.returnValue([
      actor,
      wo1,
      wo2,
      act2,
      act1,
    ]);
    elementRegistryService.getAllActivities.and.returnValue([act2, act1]);
    elementRegistryService.getAllGroups.and.returnValue([]);
    modelerService.getStory.and.returnValue(storyBOs);

    await service.applyAutoLayout();

    expect(modelerService.applyStoryUpdate).toHaveBeenCalledTimes(1);
    const result = modelerService.applyStoryUpdate.calls.first().args[0];

    // All nodes should have been positioned (left-to-right flow)
    const actorBO = result.find((bo: BusinessObject) => bo.id === 'actor1')!;
    const wo1BO = result.find((bo: BusinessObject) => bo.id === 'wo1')!;
    const wo2BO = result.find((bo: BusinessObject) => bo.id === 'wo2')!;

    // Actor → WO1 → WO2 (left to right based on activity ordering)
    expect(actorBO.x).toBeLessThan(wo2BO.x);
  });
});
