// Runs inside the Python worker. Keep JSON as text on the JS side so Python ints
// never pass through a JS number, and Python's float and integer types stay distinct.
export const PYTHON_CHECKPOINT_SOURCE = String.raw`
_memolab_reserved_names = frozenset(('note', '__builtins__', '__name__', '__memolab_last_expr__'))
_memolab_checkpoint_limit = 256 * 1024

def _memolab_user_names(ns):
    return (k for k in ns if type(k) is str and k not in _memolab_reserved_names)

def _memolab_collect_variables(ns):
    vars_list = []
    for k in list(_memolab_user_names(ns))[:60]:
        t, preview, shape = _memolab_format_value_preview(ns[k])
        vars_list.append({'name': k, 'type': t, 'preview': preview, **({'shape': shape} if shape else {})})
    return vars_list[:60]

def _memolab_checkpoint(ns, missing_names):
    names = list(_memolab_user_names(ns))
    owners = {}
    unsupported = set()
    budget = 40000
    incomplete_walk = False

    def visit(value, name, depth=0):
        nonlocal budget, incomplete_walk
        budget -= 1
        if budget < 0 or depth > 48:
            incomplete_walk = True
            return
        kind = type(value)
        if kind in (list, dict):
            key = id(value)
            if key in owners:
                unsupported.update((owners[key], name))
                return
            owners[key] = name
        elif kind not in (tuple, set, frozenset):
            if kind not in (type(None), bool, int, float, str) or (
                kind is str and len(value) > _memolab_checkpoint_limit):
                unsupported.add(name)
            return
        else:
            unsupported.add(name)
        if kind is dict:
            for key, item in value.items():
                if type(key) is not str:
                    unsupported.add(name)
                    visit(key, name, depth + 1)
                visit(item, name, depth + 1)
                if budget < 0:
                    break
        else:
            for item in value:
                visit(item, name, depth + 1)
                if budget < 0:
                    break

    for name in names:
        visit(ns[name], name)

    # The budget may have cut off alias detection, so avoid claiming recoverability.
    if incomplete_walk:
        unsupported.update(names)
    encoder = json.JSONEncoder(ensure_ascii=True, allow_nan=False, separators=(',', ':'))
    entries = []
    size = 2
    for name in names:
        if name in unsupported:
            continue
        key = encoder.encode(name)
        chunks = []
        remaining = _memolab_checkpoint_limit - size - len(key) - 2
        try:
            for chunk in encoder.iterencode(ns[name]):
                remaining -= len(chunk)
                if remaining < 0:
                    raise ValueError('checkpoint size exceeded')
                chunks.append(chunk)
            value = ''.join(chunks)
            if json.loads(key) != name or json.loads(value) != ns[name]:
                raise ValueError('binding did not round-trip')
        except (ValueError, TypeError, RecursionError):
            unsupported.add(name)
            continue
        entry = key + ':' + value
        entries.append(entry)
        size += len(entry) + 1

    carry = {name for name in missing_names if name not in ns}
    live_only = sorted(name for name in (unsupported | carry) if len(name) <= 256)
    complete = not unsupported and not carry
    return json.dumps({
        'bindings': '{' + ','.join(entries) + '}',
        'liveOnly': live_only[:1024],
        'complete': complete,
        'missingNames': sorted(carry)[:1024],
    })
def _memolab_restore_checkpoint(ns, bindings):
    recovered = json.loads(bindings)
    ns.update((k, v) for k, v in recovered.items() if k not in _memolab_reserved_names)
`;