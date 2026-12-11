/// <reference path="./webgme/webgme.d.ts" />
import type NodeState from "./NodeState";
import type { GMERelationRuleType } from "./NodeState";

import { OmittedProperties } from "./OmittedProperties";

type Core = GmeClasses.Core;

/**
 * A relation whose target path does not lead to a node in the loaded tree, such as a set
 * member left behind after its node was removed. Such targets are left out of the JSON.
 */
export interface StaleReference {
  /** Path of the node that holds the relation. */
  path: string;
  kind: "member" | "pointer" | "pointer_meta" | "children_meta";
  /** Set or pointer name; empty for children meta. */
  name: string;
  /** The path that did not resolve. */
  target: string;
}

export class Exporter {
  core: Core;
  rootNode: Core.Node;
  /** Stale references skipped by the last toJSON call. */
  stale: StaleReference[] = [];

  constructor(core: Core, rootNode: Core.Node) {
    this.core = core;
    this.rootNode = rootNode;
  }

  async _metaDictToGuids(
    meta_dict: Core.RelationRule | null,
    owner?: { path: string; kind: StaleReference["kind"]; name: string },
  ): Promise<GMERelationRuleType> {
    if (meta_dict === null) return meta_dict;
    type Entry = [string, (typeof meta_dict)[string]];
    const entries = await Promise.all(
      Object.entries(meta_dict).map(async ([key, value]): Promise<
        Entry | null
      > => {
        if (key === "min" || key === "max") return [key, value];
        const node = await this.core.loadByPath(this.rootNode, key);
        if (!node) {
          if (owner) this.stale.push({ ...owner, target: key });
          return null;
        }
        return [this.core.getGuid(node), value];
      }),
    );
    return Object.fromEntries(
      entries.filter((entry): entry is Entry => entry !== null),
    );
  }

  async toJSON(
    node: Core.Node,
    omit: OmittedProperties | boolean = new OmittedProperties(),
  ): Promise<Partial<NodeState>> {
    if (typeof omit === "boolean") {
      const omitList = omit ? ["children"] : [];
      omit = new OmittedProperties(omitList);
    } // Backwards compatible with shallow

    this.stale = [];
    return await this._toJSON(node, omit);
  }

  async _toJSON(
    node: Core.Node,
    omitted: Set<string>,
  ): Promise<Partial<NodeState>> {
    const json = {
      id: this.core.getGuid(node),
      path: this.core.getPath(node),
      guid: this.core.getGuid(node),
      attributes: {},
      attribute_meta: {},
      pointers: {},
      pointer_meta: {},
      mixins: [],
      registry: {},
      sets: {},
      member_registry: {},
      member_attributes: {},
      children: [],
      children_meta: {},
    };

    omitted.forEach((toOmit) => delete json[toOmit]);

    const promiseQueue: Promise<void>[] = [];
    Object.keys(json).forEach((key) => {
      if (this[key]) {
        // ToDo: Fix this not to use dynamic typings
        this[key](node, json, promiseQueue, omitted);
      }
    });
    await Promise.all(promiseQueue);
    return json;
  }

  attributes(
    node: Core.Node,
    json: Pick<NodeState, "attributes">,
    _promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    this.core.getOwnAttributeNames(node).forEach((name) => {
      json.attributes[name] = this.core.getAttribute(node, name);
    });
  }

  attribute_meta(
    node: Core.Node,
    json: Pick<NodeState, "attribute_meta">,
    _promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    this.core.getOwnValidAttributeNames(node).forEach((name) => {
      json.attribute_meta[name] = this.core.getAttributeMeta(node, name);
    });
  }

  sets(
    node: Core.Node,
    json: Pick<NodeState, "sets" | "member_attributes" | "member_registry">,
    promiseQueue: Promise<void>[],
    omitted: Set<string>,
  ) {
    promiseQueue.push(
      ...this.core
        .getOwnSetNames(node)
        .filter((name) => name !== "_mixins")
        .map(async (name) => {
          const paths = this.core.getMemberPaths(node, name);
          const loaded = await Promise.all(
            paths.map((path) => this.core.loadByPath(this.rootNode, path)),
          );
          const members = loaded.filter((member, index) => {
            if (!member) {
              this.stale.push({
                path: this.core.getPath(node),
                kind: "member",
                name,
                target: paths[index],
              });
            }
            return !!member;
          });
          const memberGuids = members.map((member) =>
            this.core.getGuid(member)
          );
          json.sets[name] = memberGuids;

          if (!omitted.has("member_attributes")) {
            // Alternatives to this closure variable?
            members.forEach((member) => {
              let guid = this.core.getGuid(member);
              let memberPath = this.core.getPath(member);

              json.member_attributes[name] = {};
              json.member_attributes[name][guid] = {};
              this.core
                .getMemberAttributeNames(node, name, memberPath)
                .forEach((attrName) => {
                  const value = this.core.getMemberAttribute(
                    node,
                    name,
                    memberPath,
                    attrName,
                  );
                  json.member_attributes[name][guid][
                    attrName
                  ] = value;
                });
            });
          }
          if (!omitted.has("member_registry")) {
            members.forEach((member) => {
              let guid = this.core.getGuid(member);
              let memberPath = this.core.getPath(member);

              json.member_registry[name] = {};
              json.member_registry[name][guid] = {};
              this.core
                .getMemberRegistryNames(node, name, memberPath)
                .forEach((regName) => {
                  const value = this.core.getMemberRegistry(
                    node,
                    name,
                    memberPath,
                    regName,
                  );
                  json.member_registry[name][guid][regName] = value;
                });
            });
          }
        }),
    );
  }

  pointers(
    node: Core.Node,
    json: Pick<NodeState, "pointers">,
    promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    promiseQueue.push(
      ...this.core.getOwnPointerNames(node).map(async (name) => {
        const path = this.core.getPointerPath(node, name);
        if (path) {
          const target = await this.core.loadByPath(
            this.rootNode,
            path,
          );
          if (!target) {
            this.stale.push({
              path: this.core.getPath(node),
              kind: "pointer",
              name,
              target: path,
            });
            return;
          }
          json.pointers[name] = this.core.getGuid(target);
        } else {
          json.pointers[name] = path;
        }
      }),
    );
    const baseNode = this.core.getBase(node);
    json.pointers.base = baseNode && this.core.getGuid(baseNode);
  }

  registry(
    node: Core.Node,
    json: Pick<NodeState, "registry">,
    promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    this.core.getOwnRegistryNames(node).forEach((name) => {
      json.registry[name] = this.core.getRegistry(node, name);
    });
  }

  children(
    node: Core.Node,
    json: Pick<NodeState, "children">,
    promiseQueue: Promise<void>[],
    omitted: Set<string>,
  ) {
    promiseQueue.push(
      (async () => {
        const children = await this.core.loadChildren(node);
        json.children = await Promise.all(
          children.map((child) => this._toJSON(child, omitted)),
        );
      })(),
    );
  }

  children_meta(
    node: Core.Node,
    json: Pick<NodeState, "children_meta">,
    promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    promiseQueue.push(
      this._metaDictToGuids(this.core.getChildrenMeta(node), {
        path: this.core.getPath(node),
        kind: "children_meta",
        name: "",
      }).then(
        (children_meta) => {
          json.children_meta = children_meta;
        },
      ),
    );
  }

  pointer_meta(
    node: Core.Node,
    json: Pick<NodeState, "pointer_meta">,
    promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    promiseQueue.push(
      ...this.core.getOwnValidPointerNames(node).map(async (name) => {
        const ptr_meta = this.core.getPointerMeta(node, name);
        json.pointer_meta[name] = await this._metaDictToGuids(ptr_meta, {
          path: this.core.getPath(node),
          kind: "pointer_meta",
          name,
        });
      }),
    );
  }

  mixins(
    node: Core.Node,
    json: Pick<NodeState, "mixins">,
    _promiseQueue: Promise<void>[],
    _omitted: Set<string>,
  ) {
    json.mixins = Object.values(this.core.getMixinNodes(node)).map((node) =>
      this.core.getGuid(node)
    );
  }
}
