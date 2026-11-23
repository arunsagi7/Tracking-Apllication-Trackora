"""Productivity analytics (Step 13). Managers (own department) and administrators (whole organization)."""

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.api.deps import AdminDep, AnalyticsServiceDep, ManagerDep
from app.schemas.analytics import (
    AppIconsResponse, AppsResponse, CategoryConfig, DepartmentsResponse, EmployeeDetail, EmployeePage, EmployeeSort, IdleResponse,
    Overview, SetCategory, SetPolicy, TrendsResponse,
)

router = APIRouter()

DateFrom = Annotated[date | None, Query(description="First day, organization time zone. Default: today")]
DateTo = Annotated[date | None, Query(description="Last day, organization time zone. Default: today")]
Dept = Annotated[uuid.UUID | None, Query()]
Emp = Annotated[uuid.UUID | None, Query()]


@router.get("/overview", response_model=Overview, summary="Organization / department totals")
def overview(service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
             department_id: Dept = None, employee_id: Emp = None):
    return service.overview(date_from, date_to, department_id, employee_id)


@router.get("/employees", response_model=EmployeePage, summary="Employee productivity table (paged)")
def employees(service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
              department_id: Dept = None, employee_id: Emp = None, search: Annotated[str | None, Query(max_length=100)] = None,
              sort_by: EmployeeSort = "name", sort_dir: Literal["asc", "desc"] = "asc",
              page: Annotated[int, Query(ge=1, le=10_000)] = 1, page_size: Annotated[int, Query(ge=1, le=100)] = 20):
    return service.employees(date_from, date_to, department_id, employee_id, search, sort_by, sort_dir == "desc", page, page_size)


@router.get("/employees/{employee_id}", response_model=EmployeeDetail, summary="One employee: totals, daily rows, applications")
def employee_detail(employee_id: uuid.UUID, service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None,
                    date_to: DateTo = None):
    return service.employee_detail(employee_id, date_from, date_to)


@router.get("/app-icons", response_model=AppIconsResponse, summary="Application icons and product names")
def app_icons(service: AnalyticsServiceDep, _: ManagerDep):
    return service.app_icons()


@router.get("/apps", response_model=AppsResponse, summary="Application usage")
def apps(service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
         department_id: Dept = None, employee_id: Emp = None):
    return service.apps(date_from, date_to, department_id, employee_id)


@router.get("/idle", response_model=IdleResponse, summary="Idle time")
def idle(service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
         department_id: Dept = None, employee_id: Emp = None):
    return service.idle(date_from, date_to, department_id, employee_id)


@router.get("/trends", response_model=TrendsResponse, summary="Daily, weekly or monthly trends")
def trends(service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
           department_id: Dept = None, employee_id: Emp = None, granularity: Literal["day", "week", "month"] = "day"):
    return service.trends(date_from, date_to, department_id, employee_id, granularity)


@router.get("/departments", response_model=DepartmentsResponse, summary="Department summaries")
def departments(service: AnalyticsServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
                department_id: Dept = None):
    return service.departments(date_from, date_to, department_id)


@router.get("/export/{kind}", summary="CSV export of a report with the same filters")
def export(kind: Literal["employees", "apps", "departments", "idle", "trends"], service: AnalyticsServiceDep,
           _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None, department_id: Dept = None,
           employee_id: Emp = None, search: Annotated[str | None, Query(max_length=100)] = None,
           sort_by: EmployeeSort = "name", sort_dir: Literal["asc", "desc"] = "asc",
           granularity: Literal["day", "week", "month"] = "day"):
    name, text = service.export_csv(kind, date_from, date_to, department_id, employee_id, search, sort_by,
                                    sort_dir == "desc", granularity)
    return Response(content="﻿" + text, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@router.get("/app-categories", response_model=CategoryConfig, summary="Application categories and classification policy")
def get_categories(service: AnalyticsServiceDep, _: ManagerDep):
    return service.category_config()


@router.put("/app-categories", response_model=CategoryConfig, summary="Set or remove one application's category (ADMIN)")
def set_category(data: SetCategory, service: AnalyticsServiceDep, _: AdminDep):
    return service.set_category(data.app_name, data.category)


@router.put("/classification-policy", response_model=CategoryConfig, summary="Write the classification policy text (ADMIN)")
def set_policy(data: SetPolicy, service: AnalyticsServiceDep, _: AdminDep):
    return service.set_policy(data.classification_policy)
