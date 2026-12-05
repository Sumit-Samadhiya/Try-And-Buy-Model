from asgiref.sync import async_to_sync, sync_to_async
from channels.testing import WebsocketCommunicator
from django.contrib.sessions.backends.db import SessionStore
from django.test import TransactionTestCase
from .models import SignUp, AdminLogin, TryOrder, DeliveryRider, DeliveryAssignment
from .security import fingerprint
from .order_events import order_changed


class AccountEventTests(TransactionTestCase):
    def test_order_events_reach_customer_and_admin_but_not_other_customers(self):
        from sevenshades.asgi import application
        own = SignUp.objects.create(mobileno='8000000041', emailid='event-own@example.test', password='Event-test-472!')
        other = SignUp.objects.create(mobileno='8000000042', emailid='event-other@example.test', password='Event-test-472!')
        admin = AdminLogin.objects.create(emailid='event-admin@example.test', mobileno='8000000043', password='Event-test-472!')
        order = TryOrder.objects.create(order_id='EVENT-ORDER', mobileno=own.pk)
        sessions = []
        for role, account in [('customer', own), ('customer', other), ('admin', admin)]:
            session = SessionStore()
            session['account_role'], session['account_id'], session['account_fingerprint'] = role, str(account.pk), fingerprint(account)
            session.save()
            sessions.append(session)
        async def scenario():
            sockets = [WebsocketCommunicator(application, '/ws/orders/', headers=[(b'origin', b'http://127.0.0.1:3000'), (b'cookie', ('sessionid=' + session.session_key).encode())]) for session in sessions]
            for socket in sockets:
                self.assertTrue((await socket.connect())[0])
            await sync_to_async(order_changed)(order, 'bill_generated')
            self.assertEqual((await sockets[0].receive_json_from())['data']['order_id'], order.order_id)
            self.assertEqual((await sockets[2].receive_json_from())['data']['reason'], 'bill_generated')
            self.assertTrue(await sockets[1].receive_nothing(timeout=0.1))
            await sync_to_async(sessions[0].delete)()
            await sync_to_async(order_changed)(order, 'payment_captured')
            self.assertEqual((await sockets[0].receive_output())['code'], 4403)
            await sockets[2].receive_json_from()
            for socket in sockets:
                await socket.disconnect()
        async_to_sync(scenario)()

    def test_only_assigned_rider_can_broadcast_location_updates(self):
        from sevenshades.asgi import application
        customer = SignUp.objects.create(mobileno='8000000044', emailid='loc-cust@example.test', password='Event-test-472!')
        rider = DeliveryRider.objects.create(rider_id='LOC-R1', phone='8000000045', password='Event-test-472!', status='Active')
        order = TryOrder.objects.create(order_id='LOC-ORDER', mobileno=customer.pk, assigned_rider=rider)
        DeliveryAssignment.objects.create(assignment_id='LOC-ASG-1', try_order=order, rider=rider)

        sessions = []
        for role, account in [('customer', customer), ('rider', rider)]:
            session = SessionStore()
            session['account_role'], session['account_id'], session['account_fingerprint'] = role, str(account.pk), fingerprint(account)
            session.save()
            sessions.append(session)

        async def scenario():
            cust_ws = WebsocketCommunicator(application, f'/ws/order/{order.order_id}/', headers=[(b'origin', b'http://127.0.0.1:3000'), (b'cookie', ('sessionid=' + sessions[0].session_key).encode())])
            rider_ws = WebsocketCommunicator(application, f'/ws/order/{order.order_id}/', headers=[(b'origin', b'http://127.0.0.1:3000'), (b'cookie', ('sessionid=' + sessions[1].session_key).encode())])
            self.assertTrue((await cust_ws.connect())[0])
            self.assertTrue((await rider_ws.connect())[0])

            # Customer must not be able to spoof rider location
            await cust_ws.send_json_to({'type': 'RIDER_LOCATION_UPDATE', 'data': {'latitude': 25.4484, 'longitude': 78.5685}})
            self.assertTrue(await cust_ws.receive_nothing(timeout=0.1))
            self.assertTrue(await rider_ws.receive_nothing(timeout=0.1))

            # Assigned rider can broadcast valid coordinates
            await rider_ws.send_json_to({'type': 'RIDER_LOCATION_UPDATE', 'data': {'latitude': 25.4484, 'longitude': 78.5685}})
            msg = await cust_ws.receive_json_from()
            self.assertEqual(msg['type'], 'RIDER_LOCATION_UPDATED')
            self.assertEqual(msg['data']['latitude'], 25.4484)
            self.assertEqual(msg['data']['longitude'], 78.5685)
            await rider_ws.receive_json_from()

            await cust_ws.disconnect()
            await rider_ws.disconnect()

        async_to_sync(scenario)()
