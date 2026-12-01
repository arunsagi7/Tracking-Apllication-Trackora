import uuid
from typing import Annotated

from fastapi import APIRouter, Query, status

from app.api.deps import CurrentUserDep, LeaveRequestServiceDep, ManagerDep, PaginationDep
from app.models.leave_request import LeaveStatus
from app.schemas.common import Page
from app.schemas.leave_request import LeaveDecision, LeaveRequestCreate, LeaveRequestResponse

router = APIRouter()


@router.post("/", response_model=LeaveRequestResponse, status_code=status.HTTP_201_CREATED,
             summary="Submit a leave/permission request (the signed-in employee)")
def create_leave_request(data: LeaveRequestCreate, _: CurrentUserDep, service: LeaveRequestServiceDep):
    return service.create(data)


@router.get("/mine", response_model=Page[LeaveRequestResponse],
            summary="My own leave/permission requests")
def my_leave_requests(_: CurrentUserDep, service: LeaveRequestServiceDep, pagination: PaginationDep):
    items, total = service.list_mine(pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/", response_model=Page[LeaveRequestResponse],
            summary="Requests to review (ADMIN: whole organization; MANAGER: own department)")
def list_leave_requests(
    _: ManagerDep,
    service: LeaveRequestServiceDep,
    pagination: PaginationDep,
    status_filter: Annotated[
        LeaveStatus | None, Query(alias="status", description="Filter by PENDING / APPROVED / REJECTED")
    ] = None,
):
    items, total = service.list_for_review(pagination.offset, pagination.page_size, status_filter)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.post("/{request_id}/decision", response_model=LeaveRequestResponse,
             summary="Approve or reject a request (ADMIN, MANAGER)")
def decide_leave_request(
    request_id: uuid.UUID, data: LeaveDecision, _: ManagerDep, service: LeaveRequestServiceDep
):
    return service.decide(request_id, data)
