"""Route the hosted subset of the exercise API to the existing Python Store."""
import re
from urllib.parse import parse_qs

if __package__:
    from .edge_input import validate
    from .store import ExerciseError
else:
    from edge_input import validate
    from store import ExerciseError


def checked(model, data):
    try:
        return validate(model, data)
    except ValueError as error:
        raise ExerciseError(422, str(error)) from None


def cursor(query, name):
    value = parse_qs(query, keep_blank_values=True).get(name, ["0"])
    if len(value) != 1 or not re.fullmatch(r"[0-9]{1,15}", value[0]):
        raise ExerciseError(422, "Invalid room sequence")
    return int(value[0])


def dispatch(store, method, path, query, body, token):
    if method == "POST" and path == "/rooms":
        item = checked("NewRoom", body)
        return store.create_room(item["name"], item["participantName"]), 201
    if method == "POST" and path == "/join":
        return store.join(token), 200
    member = store.authenticate(token)
    if method == "GET":
        if path == "/state":
            return store.state_for(member, after=cursor(query, "after")), 200
        if path == "/events":
            after = cursor(query, "after")
            events = store.events_for(member, after)
            return {"events": events, "latestSeq": events[-1]["seq"] if events else after}, 200
        if path == "/replay":
            through = cursor(query, "through")
            if not through:
                raise ExerciseError(422, "Choose an event")
            return store.state_for(member, through=through), 200
        if path == "/export":
            return store.export(member), 200
        if path == "/live":
            return None, 101
        if path == "/tak/status":
            return {"configured": False, "unavailable": True}, 200
    if method == "POST":
        if path == "/invitations":
            item = checked("Invitation", body)
            return store.invite(member, item["name"], item["role"]), 201
        if path == "/clock":
            return store.clock(member, checked("Clock", body)["action"]), 200
        if path == "/map":
            return store.update_map(member, body), 200
        if path == "/scenario/advance":
            checked("Empty", body)
            return store.advance_scenario(member), 200
        if path == "/reports":
            return store.add_report(member, checked("Report", body)), 201
        if path == "/requests":
            return store.add_request(member, checked("ReviewRequest", body)), 201
        if path == "/handover":
            return store.offer_handover(member, checked("Handover", body)), 201
        if match := re.fullmatch(r"/reports/(report-[0-9a-f]+)/revisions", path):
            return store.revise_report(member, match[1], checked("Revision", body)), 200
        if match := re.fullmatch(r"/requests/(request-[0-9a-f]+)/(ack|resolve)", path):
            item = checked("ReportVersion" if match[2] == "ack" else "Resolution", body)
            return store.transition_request(member, match[1], match[2], item.get("reason"),
                                            report_version=item["reportVersion"]), 200
        if match := re.fullmatch(r"/handover/(handover-[0-9a-f]+)/(accept|decline|withdraw)", path):
            checked("Empty", body)
            return store.transition_handover(member, match[1], match[2]), 200
    raise ExerciseError(404, "Unknown exercise operation")
